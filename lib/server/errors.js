// An error that carries the HTTP status and a message that is safe to show.
// `details` can hold extra structured information (for example, the lines of
// pasted text that could not be understood).
export class HttpError extends Error {
  constructor(status, message, details) {
    super(message)
    this.status = status
    this.details = details
  }
}
