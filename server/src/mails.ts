/** The text of every email. Plain text: nothing in it comes from what someone typed on the site. */
export interface Mail {
  subject: string;
  text: string;
}

const EXPIRES = 'It works for 10 minutes.';

export const signupCode = (code: string): Mail => ({
  subject: `${code} is your Boardom code`,
  text: `Your code to finish signing up is ${code}. ${EXPIRES}\n\nIf you did not sign up, ignore this email.\n`,
});

export const alreadySignedUp = (origin: string): Mail => ({
  subject: 'You already have a Boardom account',
  text:
    `Someone tried to sign up to Boardom with this address, which already has an account.\n\n` +
    `Log in: ${origin}/login\nForgot the password: ${origin}/forgot\n\nIf it was not you, ignore this email.\n`,
});

export const resetCode = (code: string): Mail => ({
  subject: `${code} is your Boardom password code`,
  text: `Your code to set a new password is ${code}. ${EXPIRES}\n\nIf you did not ask for it, ignore this email. Your password stays the same.\n`,
});

export const passwordChanged = (origin: string): Mail => ({
  subject: 'Your Boardom password was changed',
  text: `Your password was changed, and your other browsers were logged out.\n\nIf it was not you, set a new one now: ${origin}/forgot\n`,
});

export const accountDeleted: Mail = {
  subject: 'Your Boardom account was deleted',
  text: 'Your account and the boards that only you were on were deleted. Backups are gone within 30 days.\n',
};

/** To whoever runs the server, from deploy/watch.sh. */
export const alert = (text: string): Mail => ({ subject: 'Boardom needs a look', text: `${text}\n` });

export const test: Mail = {
  subject: 'Boardom test mail',
  text: 'Boardom can send mail.\n',
};
