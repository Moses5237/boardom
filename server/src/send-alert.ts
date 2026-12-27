import { readConfig } from './config.ts';
import { smtpMailer } from './mail.ts';
import { alert } from './mails.ts';

// Run by deploy/watch.sh: node send-alert.ts <address> <text>

const { smtp } = readConfig(process.env);
const [, , to, text] = process.argv;
if (!smtp || !to || !text) throw new Error('usage: send-alert.ts <address> <text>, with BOARDOM_SMTP_HOST set');
await smtpMailer(smtp)(to, alert(text));
