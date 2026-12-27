import { LIMITS } from '../../shared/src/limits.ts';

/** Every text a person reads, in one place, ready for translation. The server words its own refusals. */
export const strings = {
  appName: 'Boardom',
  loading: 'Loading',
  offline: 'Cannot reach Boardom. Check your connection.',
  unexpected: 'Something went wrong. Try again.',
  tryAgain: 'Try again',

  email: 'Email',
  name: 'Name',
  password: 'Password',
  newPassword: 'New password',
  currentPassword: 'Current password',
  showPassword: 'Show password',
  passwordHint: `At least ${LIMITS.passwordMin} characters`,
  code: 'Code',
  codeHint: '6 digits',

  login: 'Log in',
  signup: 'Sign up',
  signupClosed: 'Boardom is not taking new accounts yet.',
  haveAccount: 'I have an account',
  noAccount: 'Create an account',
  forgot: 'Forgot password',
  sendCode: 'Send code',
  backToLogin: 'Back to log in',

  checkMail: 'Check your email',
  codeSentTo: (email: string) => `Enter the code sent to ${email}. It works for 10 minutes.`,
  resetSentTo: (email: string) => `If ${email} has an account, a code was sent to it. It works for 10 minutes.`,
  confirm: 'Confirm',
  startAgain: 'Start again',
  resetTitle: 'Set a new password',
  savePassword: 'Save password',

  account: 'Account',
  signedInAs: (name: string, email: string) => `${name} (${email})`,
  changePassword: 'Change password',
  changeNote: 'This logs out your other browsers.',
  passwordSaved: 'Password changed.',
  logout: 'Log out',
  logoutAll: 'Log out everywhere',
  noPage: 'Page not found',
  home: 'Go to Boardom',
};
