import { HttpException, HttpStatus } from '@nestjs/common';

/** Délai métier (par exemple entre deux envois de lien) : le filtre d'erreurs publie `Retry-After`. */
export class RetryLaterError extends HttpException {
  constructor(
    readonly retryAfterSeconds: number,
    message: string,
  ) {
    super(message, HttpStatus.TOO_MANY_REQUESTS);
  }
}
