// A request the brain refuses, with a plain-English reason. `code` tells a page what would help:
// "pin" (show the number pad) or "grownup" (say "Ask a grown-up.").

export class Refusal extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
