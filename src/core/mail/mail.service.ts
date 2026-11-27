import { Injectable } from '@nestjs/common';
import { createTransport, Transporter } from 'nodemailer';

import { ConfigService } from '@/core/config/config.service';

export interface SendMailOptions {
  to: string;
  subject: string;
  text?: string;
  html?: string;
}

@Injectable()
export class MailService {
  private readonly transporter: Transporter;
  private readonly from: string;

  constructor(config: ConfigService) {
    const user = config.get('SMTP_USER');

    this.from = config.get('MAIL_FROM');
    this.transporter = createTransport({
      host: config.get('SMTP_HOST'),
      port: Number(config.get('SMTP_PORT')),
      secure: String(config.get('SMTP_SECURE')) === 'true',
      auth: user ? { user, pass: config.get('SMTP_PASSWORD') } : undefined,
    });
  }

  async send(options: SendMailOptions): Promise<void> {
    await this.transporter.sendMail({ from: this.from, ...options });
  }
}
