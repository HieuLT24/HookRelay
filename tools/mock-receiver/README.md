# Signed mock receiver

Set SIGNING_SECRET to the endpoint secret and run `node tools/mock-receiver/server.cjs`
(PORT defaults to 4000). Register the corresponding **public HTTPS** test URL through
your reverse proxy or tunnel; the production sender never permits loopback endpoints.
For a disposable receiver in Docker (do not expose it without a TLS proxy):

```sh
docker run --rm -p 127.0.0.1:4000:4000 -e SIGNING_SECRET -v "$PWD/tools/mock-receiver:/receiver:ro" node:24-alpine node /receiver/server.cjs
```

Paths: /ok returns 204, /fail returns 503 plus Retry-After, /flaky fails the first
time for each ID then succeeds, /timeout never sends headers. Invalid signatures,
modified bodies and stale timestamps return 401. Only authenticated requests are
used for the in-memory demo deduplication. Do not use this demo as a production mailer.
