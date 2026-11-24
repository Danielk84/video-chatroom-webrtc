export class SignalingError extends Error {
  private statusCode: number;
  constructor(message: string, status: number) {
    super(message);
    this.statusCode = status;
  }

  get getStatusCode(): number {
    return this.statusCode;
  }
}
