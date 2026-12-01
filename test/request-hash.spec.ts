import { requestHash } from '../src/modules/events/request-hash';

describe('ingestion request hash', () => {
  it('ignores object key order recursively, preserves array order and null', () => {
    expect(requestHash('order.paid', { b: [null, { b: 2, a: 1 }], a: true }))
      .toBe(requestHash('order.paid', { a: true, b: [null, { a: 1, b: 2 }] }));
    expect(requestHash('x', { a: [1, 2] })).not.toBe(requestHash('x', { a: [2, 1] }));
    expect(requestHash('x', { a: null })).not.toBe(requestHash('x', {}));
    expect(requestHash('x', {})).not.toBe(requestHash('y', {}));
  });

  it('rejects deeply nested payloads before overflowing the stack', () => {
    let payload: object = {};
    for (let i = 0; i < 70; i++) payload = { child: payload };
    expect(() => requestHash('x', payload)).toThrow('nesting');
  });
});
