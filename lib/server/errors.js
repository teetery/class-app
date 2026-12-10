// An error that carries the HTTP status and a message that is safe to show.
export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}
