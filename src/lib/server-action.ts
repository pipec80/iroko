import * as Sentry from '@sentry/nextjs';

function isNextNavigationError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'digest' in err &&
    typeof err.digest === 'string' &&
    (err.digest.startsWith('NEXT_REDIRECT;') || err.digest === 'NEXT_HTTP_ERROR_FALLBACK;404')
  );
}

/**
 * Envuelve una Server Action para capturar throws inesperados en Sentry.
 * Los errores de negocio devueltos como `{ error: 'code' }` no se capturan —
 * son flujos esperados, no bugs. Las redirecciones y los 404 de Next.js se relanzan
 * sin capturar.
 */
export function withServerAction<TArgs extends unknown[], TReturn>(
  action: (...args: TArgs) => Promise<TReturn>,
): (...args: TArgs) => Promise<TReturn> {
  return async (...args: TArgs): Promise<TReturn> => {
    try {
      return await action(...args);
    } catch (err) {
      if (isNextNavigationError(err)) throw err;

      Sentry.withScope((scope) => {
        scope.setTag('server_action', action.name);
        Sentry.captureException(err);
      });
      throw err;
    }
  };
}
