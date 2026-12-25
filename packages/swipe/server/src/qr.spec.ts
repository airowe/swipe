import { describe, expect, it } from 'bun:test';
import { encodeQr, renderQrTerminal } from './qr';

type ReferenceQr = { name: string; text: string; version: number; mask: number; rows: string[] };

// Output of `qrencode -l M -m 0`, one base-36 number per row with the leftmost module as the highest bit.
const QRENCODE_REFERENCES: ReferenceQr[] = [
  {
    name: 'a pairing link',
    text: 'swipeshop://pair?server=https%3A%2F%2Fabc-def-ghi.trycloudflare.com#code=AbCdEfGhIjKlMnOpQrStUv',
    version: 6,
    mask: 2,
    rows: [
      'rvvzn4vz e9mxon5t kgkoq2cd kh0kh0f1 kgd8dzrx eceetnwh rwyepa4f 211gow0 kuusbjwc 7o6rti42',
      'prswrknw jc6dkvy2 84ba319b bgl88drn cjj0h8gw 5t3mkjrt inen3lla kbdk6bgd 4mfxsej4 fun86k9m',
      '3at755z8 hw6h88l gldiy3hk p0bjbgeh k2oxhvr9 gem65rej lgmxn0qk 65hbknqx lwruzoro pwfoh32r',
      'g4z6efng hkvarkog k3mwizg7 2ej0ra5 rukq7bdo ebjuvbq2 kgs890cc kgmnygpw kh63gook e9mdox8a',
      'rxr2mwhs',
    ],
  },
  {
    name: 'a hand-off link',
    text: 'swipeshop://?__expo_url=https%3A%2F%2Fquiet-river-stone-lamp.trycloudflare.com%2Fm%2FAbCdEfGhIjKlMnOpQrStUvWxYzAbCdEf%2F',
    version: 7,
    mask: 6,
    rows: [
      'cewvpv6v3 6do1xzz9d 93rmgdpi5 929m1kajh 93scjhd25 6cin86p1d cenaj8hhb 3uh37cw 7s2nouc2f',
      '2k3xcmcc6 2j4u9vzif b5bw1g1pb avoqeyxjv 2f62nnv0n bux48atds byo5kfde5 7yblqo77k 3qpnwdfvf',
      '680nexp8l aqeq2ulgf aw1jyiho0 6nh6339r1 9vnatad03 6nlus1nvb 7sg8kyg3f ay2x43kgc 7zlthypm4',
      '303h5zvat 9wvnv19ww 3ktzbbgft bf260fzp1 8l6hyjgy4 1jwfqbhy8 3kf4ragqa iz7me95n 5xxbq9gxx',
      '7ilfs0t8c 1j468g0g cf5bt5c2m 6cztz12cf 93k2j4jcj 936fjtpxr 92hjue7vd 6ch08s0an cedf9xa7o',
    ],
  },
];

const toRow = (cells: boolean[]) => BigInt(`0b${cells.map(Number).join('')}`).toString(36);

describe('QR encoder', () => {
  it('renders a square matrix with finder patterns and a quiet zone', () => {
    const qr = encodeQr('hello');
    expect(qr.version).toBe(1);
    expect(qr.modules).toHaveLength(21);
    for (const row of qr.modules) expect(row).toHaveLength(21);
    expect(qr.modules[0][0]).toBe(true);
    expect(qr.modules[0][6]).toBe(true);
    expect(qr.modules[6][0]).toBe(true);
    const rendered = renderQrTerminal(qr.modules);
    expect(rendered.split('\n').length).toBeGreaterThan(10);
    expect(rendered).toContain('▀');
  });

  it.each(QRENCODE_REFERENCES)('matches qrencode for $name', ({ text, version, mask, rows }) => {
    const qr = encodeQr(text, { mask });
    expect(qr.version).toBe(version);
    expect(qr.modules.map(toRow)).toEqual(rows.join(' ').split(' '));
  });
});
