/** Print a `proofshot: <msg>` error to stderr and exit non-zero. */
export function die(msg: string): never {
  process.stderr.write(`proofshot: ${msg}\n`);
  process.exit(1);
}

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));
