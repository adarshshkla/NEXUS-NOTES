import { auth } from '../firebase';

/**
 * fetch() wrapper that attaches the current Firebase user's ID token as
 * `Authorization: Bearer <token>`. The backend now verifies every request's
 * identity instead of trusting a client-supplied user_id, so every call to
 * our API needs to go through this (or getIdTokenForQueryParam() for the
 * one place that can't send a header).
 */
export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const user = auth?.currentUser;
  if (!user) {
    throw new Error('Not signed in — please log in again.');
  }
  const token = await user.getIdToken();
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  return fetch(input, { ...init, headers });
}

/**
 * For the one endpoint that can't receive a header: the browser's native
 * EventSource (used for the video-notes SSE progress stream) has no way to
 * set custom headers, so the ID token has to ride along as a `?token=`
 * query param instead.
 */
export async function getIdTokenForQueryParam(): Promise<string> {
  const user = auth?.currentUser;
  if (!user) {
    throw new Error('Not signed in — please log in again.');
  }
  return user.getIdToken();
}
