import { WebSocket } from 'ws';
import { WsNodeClient } from '../remote/ws-node.client.js';
import { TASK_PROTOCOL_VERSION } from '../../application/task-protocol.js';
import type { NodeToAppFrame } from '../remote/node-protocol.js';

describe('WsNodeClient: frame quá giới hạn của app', () => {
  const setup = () => {
    const sent: string[] = [];
    const errors: string[] = [];
    const client = new WsNodeClient({
      nodeId: 'n1',
      appUrl: 'ws://127.0.0.1:1',
      token: 'x'.repeat(16),
      catalog: {},
      maxFrameBytes: 1024,
      logger: { error: (m: unknown) => errors.push(String(m)) },
    });
    const c = client as unknown as {
      _ws: { readyState: number; send: (t: string) => void };
      _send: (f: NodeToAppFrame) => void;
    };
    c._ws = { readyState: WebSocket.OPEN, send: (t) => sent.push(t) };
    const data = (payload: unknown): NodeToAppFrame => ({
      type: 'task',
      envelope: {
        v: TASK_PROTOCOL_VERSION,
        taskId: 'polymarket-sports',
        msg: { type: 'data', seq: 1, sentAt: 0, channel: 'events', payload },
      },
    });
    return { sent, errors, send: (f: NodeToAppFrame) => c._send(f), data };
  };

  it('frame nhỏ gửi bình thường', () => {
    const t = setup();
    t.send(t.data('ok'));
    expect(t.sent).toHaveLength(1);
    expect(t.errors).toEqual([]);
  });

  it('frame lớn: không gửi (tránh app đóng cả kết nối), báo lỗi không fatal cho đúng task, log task + channel', () => {
    const t = setup();
    t.send(t.data('x'.repeat(4096)));
    expect(t.sent).toHaveLength(1);
    const frame = JSON.parse(t.sent[0]) as {
      envelope: {
        taskId: string;
        msg: { type: string; fatal: boolean; message: string };
      };
    };
    expect(frame.envelope.taskId).toBe('polymarket-sports');
    expect(frame.envelope.msg).toMatchObject({ type: 'error', fatal: false });
    expect(frame.envelope.msg.message).toContain(
      'FRAME_TOO_LARGE: polymarket-sports data/events',
    );
    expect(t.errors[0]).toContain('polymarket-sports data/events');
  });
});
