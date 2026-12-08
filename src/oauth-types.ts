export type OAuthEnv = {
  OAUTH_KV: KVNamespace;
  ACCOUNT_QUOTA: DurableObjectNamespace;
  RATE_LIMIT_PER_HOUR?: string;
  RATE_LIMIT_PER_UTC_DAY?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
};
