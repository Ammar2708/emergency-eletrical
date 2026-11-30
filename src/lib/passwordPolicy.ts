export const PASSWORD_MIN_LENGTH=8;
export function validPassword(value:string) {
  try {return [...value].length>=PASSWORD_MIN_LENGTH && encodeURIComponent(value).replace(/%[A-F\d]{2}/gi,'x').length<=72;} catch {return false;}
}
export const PASSWORD_HELP='Use at least 8 characters, with at most 72 UTF-8 bytes.';
