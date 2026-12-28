import { readSmtp } from './config.ts';
import { smtpMailer } from './mail.ts';

// Run by deploy/watch.sh: node send-alert.ts <address> <subject> <text>

const smtp = readSmtp(process.env);
const [, , to, subject, text] = process.argv;
if (!smtp || !to || !subject || !text)
  throw new Error('usage: send-alert.ts <address> <subject> <text>, with BOARDOM_SMTP_HOST set');
await smtpMailer(smtp)(to, { subject, text: `${text}\n` });
