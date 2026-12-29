export function logServerError(context:string,error:unknown){
  const errorName=error instanceof Error?error.name:'UnknownError';
  console.error(`[server] ${context}: ${errorName}`);
}
