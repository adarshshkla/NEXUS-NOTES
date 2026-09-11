// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

contract FundVault {
    address public owner;
    
    mapping(address => bool) public auditors;
    
    enum EscrowStatus { PENDING, RELEASED, FROZEN, CANCELLED }
    
    struct Escrow {
        address vendor;
        uint256 amount;
        uint256 releaseTime;
        EscrowStatus status;
        uint256 unfreezeVotes;
        uint256 cancelVotes;
    }
    
    mapping(uint256 => Escrow) public escrows;
    uint256 public escrowCounter;
    
    uint256 public requiredVotes = 2; // Default required votes
    
    mapping(uint256 => mapping(address => bool)) public hasVotedUnfreeze;
    mapping(uint256 => mapping(address => bool)) public hasVotedCancel;
    
    event Deposit(address indexed sender, uint256 amount);
    event EscrowCreated(uint256 indexed escrowId, address indexed vendor, uint256 amount, uint256 releaseTime);
    event EscrowReleased(uint256 indexed escrowId, address indexed vendor, uint256 amount);
    event EscrowFrozen(uint256 indexed escrowId, address indexed auditor);
    event EscrowUnfrozen(uint256 indexed escrowId);
    event EscrowCancelled(uint256 indexed escrowId, uint256 amountReturned);
    event AuditorAdded(address indexed auditor);
    
    modifier onlyOwner() {
        require(msg.sender == owner, "Only owner can call this");
        _;
    }
    
    modifier onlyAuditor() {
        require(auditors[msg.sender], "Only auditor can call this");
        _;
    }
    
    constructor() {
        owner = msg.sender;
        auditors[msg.sender] = true; // Owner is also an auditor by default
    }
    
    function addAuditor(address _auditor) external onlyOwner {
        auditors[_auditor] = true;
        emit AuditorAdded(_auditor);
    }
    
    function setRequiredVotes(uint256 _requiredVotes) external onlyOwner {
        requiredVotes = _requiredVotes;
    }
    
    function depositFunds() external payable {
        emit Deposit(msg.sender, msg.value);
    }
    
    function createEscrow(address _vendor, uint256 _amount, uint256 _lockDuration) external onlyOwner {
        require(address(this).balance >= _amount, "Insufficient funds in treasury");
        
        uint256 escrowId = escrowCounter++;
        escrows[escrowId] = Escrow({
            vendor: _vendor,
            amount: _amount,
            releaseTime: block.timestamp + _lockDuration,
            status: EscrowStatus.PENDING,
            unfreezeVotes: 0,
            cancelVotes: 0
        });
        
        emit EscrowCreated(escrowId, _vendor, _amount, escrows[escrowId].releaseTime);
    }
    
    function withdraw(uint256 _escrowId) external {
        Escrow storage escrow = escrows[_escrowId];
        require(msg.sender == escrow.vendor, "Only vendor can withdraw");
        require(block.timestamp >= escrow.releaseTime, "Time-lock has not expired");
        require(escrow.status == EscrowStatus.PENDING, "Escrow is not pending");
        
        escrow.status = EscrowStatus.RELEASED;
        payable(escrow.vendor).transfer(escrow.amount);
        
        emit EscrowReleased(_escrowId, escrow.vendor, escrow.amount);
    }
    
    function freezeTransaction(uint256 _escrowId) external onlyAuditor {
        Escrow storage escrow = escrows[_escrowId];
        require(escrow.status == EscrowStatus.PENDING, "Can only freeze pending escrows");
        
        escrow.status = EscrowStatus.FROZEN;
        emit EscrowFrozen(_escrowId, msg.sender);
    }
    
    function voteToUnfreeze(uint256 _escrowId) external onlyAuditor {
        Escrow storage escrow = escrows[_escrowId];
        require(escrow.status == EscrowStatus.FROZEN, "Escrow is not frozen");
        require(!hasVotedUnfreeze[_escrowId][msg.sender], "Auditor already voted to unfreeze");
        
        hasVotedUnfreeze[_escrowId][msg.sender] = true;
        escrow.unfreezeVotes++;
        
        if (escrow.unfreezeVotes >= requiredVotes) {
            escrow.status = EscrowStatus.PENDING;
            // Reset votes in case it gets frozen again
            escrow.unfreezeVotes = 0;
            escrow.cancelVotes = 0;
            emit EscrowUnfrozen(_escrowId);
        }
    }
    
    function voteToCancel(uint256 _escrowId) external onlyAuditor {
        Escrow storage escrow = escrows[_escrowId];
        require(escrow.status == EscrowStatus.FROZEN, "Escrow is not frozen");
        require(!hasVotedCancel[_escrowId][msg.sender], "Auditor already voted to cancel");
        
        hasVotedCancel[_escrowId][msg.sender] = true;
        escrow.cancelVotes++;
        
        if (escrow.cancelVotes >= requiredVotes) {
            escrow.status = EscrowStatus.CANCELLED;
            // Funds remain in the contract treasury
            emit EscrowCancelled(_escrowId, escrow.amount);
        }
    }
    
    // Fallback to receive ETH directly
    receive() external payable {
        emit Deposit(msg.sender, msg.value);
    }
}
