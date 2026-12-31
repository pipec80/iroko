/**
 * Environment tagged on analytics and error events. Vercel injects its own;
 * other hosts declare NEXT_PUBLIC_APP_ENV. Undeclared runs are `local`.
 */
export function deploymentEnvironment(): string {
  return process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.NEXT_PUBLIC_APP_ENV ?? 'local';
}
