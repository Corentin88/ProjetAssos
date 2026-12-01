import { connect } from 'node:net';
import { lstat } from 'node:fs/promises';
import { socketPath } from './pdf-wire.ts';

const socket = await lstat(socketPath).catch(() => null);
if (!socket?.isSocket() || (socket.mode & 0o777) !== 0o660 ||
    socket.uid !== process.getuid() || socket.gid !== process.getgid()) process.exit(1);

const connection = connect(socketPath);
connection.setTimeout(1000);
connection.once('timeout', () => process.exit(1));
connection.once('error', () => process.exit(1));
connection.once('connect', () => connection.destroy());
