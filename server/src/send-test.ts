import { readConfig } from './config.ts';
import { smtpMailer } from './mail.ts';
import { test } from './mails.ts';

// Run by deploy/set-mail.sh: node send-test.ts <address>

const { smtp } = readConfig(process.env);
const to = process.argv[2];
if (!smtp || !to) throw new Error('usage: send-test.ts <address>, with BOARDOM_SMTP_HOST set');
await smtpMailer(smtp)(to, test);
console.log('The mail server took the test mail.');
