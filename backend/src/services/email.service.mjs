import net from 'node:net';
import tls from 'node:tls';
import { randomBytes } from 'node:crypto';
import { config } from '../config.mjs';

const emailConfig = config.email;

export const isEmailConfigured = () =>
  !!(emailConfig.host && emailConfig.user && emailConfig.password && emailConfig.from);

const assertConfigured = () => {
  if (!isEmailConfigured()) {
    const error = new Error('Chưa cấu hình SMTP để gửi email.');
    error.code = 'EMAIL_NOT_CONFIGURED';
    throw error;
  }
};

const connectSocket = (host, port, secure) =>
  new Promise((resolve, reject) => {
    const socket = secure
      ? tls.connect({ host, port, servername: host })
      : net.connect({ host, port });
    const timer = setTimeout(() => socket.destroy(new Error('SMTP connection timed out')), 15000);
    socket.once(secure ? 'secureConnect' : 'connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });

const attachReader = (socket) => {
  let buffer = '';
  let responseLines = [];
  const responses = [];
  const waiters = [];

  socket.setEncoding('utf8');
  socket.on('data', (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf('\r\n')) >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 2);
      responseLines.push(line);
      if (/^\d{3} /.test(line)) {
        const response = responseLines.join('\n');
        responseLines = [];
        const waiter = waiters.shift();
        if (waiter) waiter(response);
        else responses.push(response);
      }
    }
  });

  return () =>
    responses.length
      ? Promise.resolve(responses.shift())
      : new Promise((resolve, reject) => {
          const waiter = (response) => resolve(response);
          waiters.push(waiter);
          socket.once('error', reject);
          socket.once('close', () => reject(new Error('SMTP connection closed')));
        });
};

const responseCode = (response) => Number(response.slice(0, 3));

const expect = async (read, allowed, action) => {
  const response = await read();
  if (!allowed.includes(responseCode(response))) {
    throw new Error(`SMTP ${action} failed (${responseCode(response)}).`);
  }
  return response;
};

const sendCommand = async (socket, read, command, allowed, action) => {
  socket.write(`${command}\r\n`);
  return expect(read, allowed, action);
};

const encodeSubject = (value) => `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
const base64Lines = (value) => Buffer.from(value, 'utf8').toString('base64').match(/.{1,76}/g)?.join('\r\n') ?? '';

export const sendEmail = async ({ to, subject, text, html }) => {
  assertConfigured();
  const { host, port, secure, user, password, from } = emailConfig;
  let socket = await connectSocket(host, port, secure);
  let read = attachReader(socket);

  try {
    await expect(read, [220], 'greeting');
    await sendCommand(socket, read, 'EHLO store-manager.local', [250], 'EHLO');

    if (!secure) {
      await sendCommand(socket, read, 'STARTTLS', [220], 'STARTTLS');
      socket = await new Promise((resolve, reject) => {
        const secured = tls.connect({ socket, servername: host });
        secured.once('secureConnect', () => resolve(secured));
        secured.once('error', reject);
      });
      read = attachReader(socket);
      await sendCommand(socket, read, 'EHLO store-manager.local', [250], 'EHLO after STARTTLS');
    }

    const credentials = Buffer.from(`\0${user}\0${password}`).toString('base64');
    await sendCommand(socket, read, `AUTH PLAIN ${credentials}`, [235], 'authentication');
    await sendCommand(socket, read, `MAIL FROM:<${from}>`, [250], 'sender');
    await sendCommand(socket, read, `RCPT TO:<${to}>`, [250, 251], 'recipient');
    await sendCommand(socket, read, 'DATA', [354], 'message start');

    const boundary = `store-manager-${randomBytes(12).toString('hex')}`;
    const parts = [
      `--${boundary}`,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      base64Lines(text),
    ];
    if (html) {
      parts.push(
        `--${boundary}`,
        'Content-Type: text/html; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
        '',
        base64Lines(html)
      );
    }
    parts.push(`--${boundary}--`);

    const body = [
      `From: Store Manager <${from}>`,
      `To: <${to}>`,
      `Subject: ${encodeSubject(subject)}`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      '',
      parts.join('\r\n'),
      '.',
      '',
    ].join('\r\n');
    socket.write(body);
    await expect(read, [250], 'message delivery');
    await sendCommand(socket, read, 'QUIT', [221], 'QUIT');
  } finally {
    socket.destroy();
  }
};
