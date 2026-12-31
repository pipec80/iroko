/** Next.js only logs a failed `register()` and stays up, answering with errors. */
export async function stopServer(error: unknown): Promise<never> {
  const message = error instanceof Error ? error.message : String(error);
  await new Promise<void>((resolve) => {
    process.stderr.write(`${message}\n`, () => resolve());
  });
  process.exit(1);
}
