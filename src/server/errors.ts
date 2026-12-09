export class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }
export const forbidden = (m = 'You do not have permission to do that') => new HttpError(403, m);
export const notFound = (m = 'Not found') => new HttpError(404, m);
export const unauthorized = (m = 'Please log in') => new HttpError(401, m);
export const conflict = (m: string) => new HttpError(409, m);
export const bad = (m: string) => new HttpError(400, m);
