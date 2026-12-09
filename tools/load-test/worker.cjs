// Test-only entry point: same worker as production, with exactly one loopback fixture.
const { Test } = require('@nestjs/testing');
const { DeliveryEngineModule } = require('../../dist/infrastructure/delivery-engine/delivery-engine.module');
const { DeliveryDispatcher } = require('../../dist/infrastructure/queue/delivery-dispatcher');
const { EndpointUrlValidationService } = require('../../dist/modules/endpoints/endpoint-url-validation.service');

async function main() {
  const fixture = new URL(process.env.TEST_RECEIVER);
  if (fixture.hostname !== '127.0.0.1' || process.env.NODE_ENV !== 'test') throw Error('Expected isolated local fixture');
  const app = await Test.createTestingModule({ imports: [DeliveryEngineModule] })
    .overrideProvider(EndpointUrlValidationService).useValue({
      validate(url) {
        if (url !== fixture.href) throw Error('Unexpected receiver');
        return { url, addresses: [{ address: '127.0.0.1', family: 4 }] };
      },
    }).compile();
  await app.init();
  app.get(DeliveryDispatcher).start();
  process.send('ready');
}
main().catch(() => process.exit(1));
