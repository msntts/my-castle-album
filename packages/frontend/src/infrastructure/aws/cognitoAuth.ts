import { CognitoUserPool } from 'amazon-cognito-identity-js';

let _userPool: CognitoUserPool | null = null;

export function getUserPool(): CognitoUserPool | null {
  const userPoolId = import.meta.env.VITE_COGNITO_USER_POOL_ID as string | undefined;
  const clientId = import.meta.env.VITE_COGNITO_CLIENT_ID as string | undefined;
  if (!userPoolId || !clientId) return null;
  if (!_userPool) {
    _userPool = new CognitoUserPool({
      UserPoolId: userPoolId,
      ClientId: clientId,
      Storage: window.sessionStorage,
    });
  }
  return _userPool;
}
