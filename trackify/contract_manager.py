import time
import os
from web3 import Web3
from solcx import compile_standard, install_solc

# Install specific solc version if not present
solc_version = "0.8.0"

def get_raw_tx(signed_txn):
    try:
        return signed_txn.raw_transaction
    except AttributeError:
        return signed_txn.rawTransaction

def compile_contract(contract_path):
    print(f"Ensuring solc {solc_version} is installed...")
    install_solc(solc_version)

    with open(contract_path, "r") as file:
        contract_source = file.read()

    print("Compiling contract...")
    compiled_sol = compile_standard(
        {
            "language": "Solidity",
            "sources": {os.path.basename(contract_path): {"content": contract_source}},
            "settings": {
                "outputSelection": {
                    "*": {
                        "*": ["abi", "metadata", "evm.bytecode", "evm.bytecode.sourceMap"]
                    }
                }
            },
        },
        solc_version=solc_version,
    )

    contract_name = os.path.basename(contract_path).split('.')[0]
    contract_interface = compiled_sol["contracts"][os.path.basename(contract_path)][contract_name]
    bytecode = contract_interface["evm"]["bytecode"]["object"]
    abi = contract_interface["abi"]
    
    return abi, bytecode

def deploy_contract(w3, private_key, abi, bytecode):
    print("Deploying contract...")
    account = w3.eth.account.from_key(private_key)
    FundVault = w3.eth.contract(abi=abi, bytecode=bytecode)
    
    nonce = w3.eth.get_transaction_count(account.address)
    transaction = FundVault.constructor().build_transaction({
        "chainId": w3.eth.chain_id,
        "gasPrice": w3.eth.gas_price,
        "from": account.address,
        "nonce": nonce,
    })
    
    signed_txn = w3.eth.account.sign_transaction(transaction, private_key=private_key)
    tx_hash = w3.eth.send_raw_transaction(get_raw_tx(signed_txn))
    
    print("Waiting for transaction receipt...")
    tx_receipt = w3.eth.wait_for_transaction_receipt(tx_hash)
    
    try:
        contract_address = tx_receipt.contractAddress
    except AttributeError:
        contract_address = tx_receipt['contractAddress']

    print(f"Contract deployed to {contract_address}")
    return contract_address

def deposit_funds(w3, private_key, contract, amount_eth):
    account = w3.eth.account.from_key(private_key)
    nonce = w3.eth.get_transaction_count(account.address)
    
    print(f"Depositing {amount_eth} ETH...")
    tx = contract.functions.depositFunds().build_transaction({
        "chainId": w3.eth.chain_id,
        "gasPrice": w3.eth.gas_price,
        "from": account.address,
        "nonce": nonce,
        "value": w3.to_wei(amount_eth, "ether")
    })
    
    signed_txn = w3.eth.account.sign_transaction(tx, private_key=private_key)
    tx_hash = w3.eth.send_raw_transaction(get_raw_tx(signed_txn))
    w3.eth.wait_for_transaction_receipt(tx_hash)
    print("Funds deposited successfully.")

def create_escrow(w3, private_key, contract, vendor_address, amount_eth, lock_duration_sec):
    account = w3.eth.account.from_key(private_key)
    nonce = w3.eth.get_transaction_count(account.address)
    
    amount_wei = w3.to_wei(amount_eth, "ether")
    print(f"Creating escrow for vendor {vendor_address} with {amount_eth} ETH...")
    
    tx = contract.functions.createEscrow(vendor_address, amount_wei, lock_duration_sec).build_transaction({
        "chainId": w3.eth.chain_id,
        "gasPrice": w3.eth.gas_price,
        "from": account.address,
        "nonce": nonce,
    })
    
    signed_txn = w3.eth.account.sign_transaction(tx, private_key=private_key)
    tx_hash = w3.eth.send_raw_transaction(get_raw_tx(signed_txn))
    w3.eth.wait_for_transaction_receipt(tx_hash)
    
    escrow_id = contract.functions.escrowCounter().call() - 1
    print(f"Escrow created successfully with ID: {escrow_id}")
    return escrow_id

def withdraw(w3, vendor_private_key, contract, escrow_id):
    account = w3.eth.account.from_key(vendor_private_key)
    nonce = w3.eth.get_transaction_count(account.address)
    
    print(f"Vendor {account.address} attempting to withdraw escrow {escrow_id}...")
    tx = contract.functions.withdraw(escrow_id).build_transaction({
        "chainId": w3.eth.chain_id,
        "gasPrice": w3.eth.gas_price,
        "from": account.address,
        "nonce": nonce,
    })
    
    signed_txn = w3.eth.account.sign_transaction(tx, private_key=vendor_private_key)
    tx_hash = w3.eth.send_raw_transaction(get_raw_tx(signed_txn))
    w3.eth.wait_for_transaction_receipt(tx_hash)
    print("Withdrawal successful!")

def freeze_transaction(w3, auditor_private_key, contract, escrow_id):
    account = w3.eth.account.from_key(auditor_private_key)
    nonce = w3.eth.get_transaction_count(account.address)
    
    print(f"Auditor {account.address} freezing escrow {escrow_id}...")
    tx = contract.functions.freezeTransaction(escrow_id).build_transaction({
        "chainId": w3.eth.chain_id,
        "gasPrice": w3.eth.gas_price,
        "from": account.address,
        "nonce": nonce,
    })
    
    signed_txn = w3.eth.account.sign_transaction(tx, private_key=auditor_private_key)
    tx_hash = w3.eth.send_raw_transaction(get_raw_tx(signed_txn))
    w3.eth.wait_for_transaction_receipt(tx_hash)
    print("Escrow frozen.")

def vote_on_escrow(w3, auditor_private_key, contract, escrow_id, vote_type="unfreeze"):
    account = w3.eth.account.from_key(auditor_private_key)
    nonce = w3.eth.get_transaction_count(account.address)
    
    print(f"Auditor {account.address} voting to {vote_type} escrow {escrow_id}...")
    
    if vote_type == "unfreeze":
        tx = contract.functions.voteToUnfreeze(escrow_id).build_transaction
    else:
        tx = contract.functions.voteToCancel(escrow_id).build_transaction
        
    transaction = tx({
        "chainId": w3.eth.chain_id,
        "gasPrice": w3.eth.gas_price,
        "from": account.address,
        "nonce": nonce,
    })
    
    signed_txn = w3.eth.account.sign_transaction(transaction, private_key=auditor_private_key)
    tx_hash = w3.eth.send_raw_transaction(get_raw_tx(signed_txn))
    w3.eth.wait_for_transaction_receipt(tx_hash)
    print(f"Voted to {vote_type} successfully.")

def add_auditor(w3, owner_private_key, contract, new_auditor_address):
    account = w3.eth.account.from_key(owner_private_key)
    nonce = w3.eth.get_transaction_count(account.address)
    
    print(f"Owner {account.address} adding auditor {new_auditor_address}...")
    tx = contract.functions.addAuditor(new_auditor_address).build_transaction({
        "chainId": w3.eth.chain_id,
        "gasPrice": w3.eth.gas_price,
        "from": account.address,
        "nonce": nonce,
    })
    
    signed_txn = w3.eth.account.sign_transaction(tx, private_key=owner_private_key)
    tx_hash = w3.eth.send_raw_transaction(get_raw_tx(signed_txn))
    w3.eth.wait_for_transaction_receipt(tx_hash)
    print("Auditor added.")

if __name__ == "__main__":
    print("Contract Manager Script")
    
    # Try to connect to Ganache, fallback to EthTester
    w3 = Web3(Web3.HTTPProvider('http://127.0.0.1:8545'))
    
    if not w3.is_connected():
        print("Ganache not found on http://127.0.0.1:8545. Using EthTester (Local Mock Provider)...")
        w3 = Web3(Web3.EthereumTesterProvider())
    else:
        print("Connected to local Ganache node.")
        
    # Get accounts
    accounts = w3.eth.accounts
    owner_address = accounts[0]
    vendor_address = accounts[1]
    auditor_address = accounts[2]
    
    # In eth-tester or default unlocked web3 nodes, we don't strictly need private keys 
    # if the account is unlocked, but for this script we sign raw txs, so we need private keys.
    # eth-tester provides default private keys in Web3.EthereumTesterProvider
    print("\n--- Starting Test Flow ---")
    abi, bytecode = compile_contract("FundVault.sol")
    
    # For eth-tester, we just use the unlocked accounts without signing manually
    # Let's override deploy and transact functions locally just for the test if using eth-tester,
    # OR we just use the w3.eth API directly for the demo flow since the main script assumes private keys.
    
    # Because our script requires private keys, let's just write a simplified demo using w3.eth directly 
    # to demonstrate the contract works.
    
    print("\n[1] Deploying Contract...")
    FundVault = w3.eth.contract(abi=abi, bytecode=bytecode)
    tx_hash = FundVault.constructor().transact({"from": owner_address})
    tx_receipt = w3.eth.wait_for_transaction_receipt(tx_hash)
    contract_address = tx_receipt.contractAddress
    contract = w3.eth.contract(address=contract_address, abi=abi)
    print(f"Contract deployed at: {contract_address}")
    
    print("\n[2] Depositing 10 ETH into Treasury...")
    tx_hash = contract.functions.depositFunds().transact({"from": owner_address, "value": w3.to_wei(10, "ether")})
    w3.eth.wait_for_transaction_receipt(tx_hash)
    print("Treasury balance:", w3.from_wei(w3.eth.get_balance(contract_address), "ether"), "ETH")
    
    print("\n[3] Adding Auditor...")
    tx_hash = contract.functions.addAuditor(auditor_address).transact({"from": owner_address})
    w3.eth.wait_for_transaction_receipt(tx_hash)
    
    print("\n[4] Creating Escrow for Vendor (Lock duration: 0 seconds for test)...")
    amount_wei = w3.to_wei(5, "ether")
    tx_hash = contract.functions.createEscrow(vendor_address, amount_wei, 0).transact({"from": owner_address})
    w3.eth.wait_for_transaction_receipt(tx_hash)
    
    escrow_id = contract.functions.escrowCounter().call() - 1
    print(f"Escrow {escrow_id} created.")
    
    print("\n[5] Auditor Freezing Escrow...")
    tx_hash = contract.functions.freezeTransaction(escrow_id).transact({"from": auditor_address})
    w3.eth.wait_for_transaction_receipt(tx_hash)
    
    escrow_info = contract.functions.escrows(escrow_id).call()
    print(f"Escrow Status (2=FROZEN): {escrow_info[3]}")
    
    print("\n[6] Auditors Voting to Unfreeze...")
    # Owner is also auditor by default
    tx_hash1 = contract.functions.voteToUnfreeze(escrow_id).transact({"from": owner_address})
    tx_hash2 = contract.functions.voteToUnfreeze(escrow_id).transact({"from": auditor_address})
    w3.eth.wait_for_transaction_receipt(tx_hash1)
    w3.eth.wait_for_transaction_receipt(tx_hash2)
    
    escrow_info = contract.functions.escrows(escrow_id).call()
    print(f"Escrow Status (0=PENDING): {escrow_info[3]}")
    
    print("\n[7] Vendor Withdrawing Funds...")
    balance_before = w3.eth.get_balance(vendor_address)
    tx_hash = contract.functions.withdraw(escrow_id).transact({"from": vendor_address})
    w3.eth.wait_for_transaction_receipt(tx_hash)
    balance_after = w3.eth.get_balance(vendor_address)
    
    print(f"Vendor gained roughly: {w3.from_wei(balance_after - balance_before, 'ether')} ETH (minus gas fees)")
    
    print("\n--- Test Flow Completed successfully! ---")
