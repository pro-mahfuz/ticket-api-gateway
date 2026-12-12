# Sabre Ticket API Gateway

A TypeScript/Express gateway for Sabre flight shopping, offer repricing, GDS PNR creation, NDC order creation, booking retrieval, and cancellation.

## Features

- Sabre sessionless OAuth token acquisition with in-memory token reuse and one retry on `401`
- Bargain Finder Max v5 (`/v5/offers/shop`) with ATPCO/GDS, NDC, and LCC sources
- Mapping for Sabre Grouped Itinerary Response and classic OTA responses
- NDC repricing through `/v1/offers/price`
- NDC order creation through `/v1/orders/create`
- GDS PNR creation through `/v2.5.0/passenger/records`
- Unified retrieval/cancellation through Booking Management
- Redis offer storage in production, with a zero-setup in-memory fallback
- Per-agent offer isolation, expiry, input validation, rate limiting, security headers, and structured logs
- Strict TypeScript and automated tests

## Requirements

- Node.js 20 or later
- Sabre CERT or production credentials with each API activated for your PCC
- Redis for multi-instance/production deployments (optional for local development)

## Setup

```bash
npm install
copy .env.example .env
npm run dev
```

Configure Sabre's sessionless OAuth v2 credentials:

- Set `SABRE_USERNAME`, `SABRE_PASSWORD`, and `SABRE_PCC`. The username is treated as an opaque string exactly as provided—normally Sabre's complete `V1:username:PCC:domain` value. The gateway never parses, prefixes, or compares it with `SABRE_PCC`; it only applies the required OAuth v2 encoding.

Sabre API access is product- and PCC-specific. A valid token does not by itself activate BFM, Offers & Orders, Create PNR, or Booking Management.

## Scripts

```bash
npm run dev
npm run typecheck
npm test
npm run build
npm start
```

## HTTP API

If `API_KEY` is configured, send `x-api-key` on every request. Send `x-agent-id` to isolate cached offers between callers; it defaults to `public`.

### Health

```http
GET /health
```

### Search flights

```http
POST /api/v1/flights/search
Content-Type: application/json
x-agent-id: demo-agent

{
  "slices": [
    { "origin": "DXB", "destination": "LHR", "departureDate": "2027-02-10" },
    { "origin": "LHR", "destination": "DXB", "departureDate": "2027-02-20" }
  ],
  "passengers": { "adults": 1, "children": 0, "infants": 0 },
  "cabinClass": "ECONOMY",
  "currency": "AED",
  "directOnly": false,
  "maxResults": 30
}
```

### Revalidate an offer

```http
POST /api/v1/flights/offers/{offerId}/revalidate
x-agent-id: demo-agent
```

NDC offers are repriced using Sabre Offers Price. GDS offers are anchored and shopped again. Always use the returned price before showing a final checkout total.

### Create a booking

```http
POST /api/v1/bookings
Content-Type: application/json
x-agent-id: demo-agent

{
  "offerId": "f31e9c21-bd12-4c64-a53a-3fd241085ec1",
  "passengers": [
    {
      "typeCode": "ADT",
      "givenName": "JOHN",
      "surname": "DOE",
      "birthdate": "1988-05-10",
      "genderCode": "M"
    }
  ],
  "contact": {
    "phone": "971500000000",
    "email": "john@example.com"
  }
}
```

The gateway reprices immediately before booking and consumes the cached offer after a successful booking. The endpoint creates an NDC order for NDC content and a PNR for ATPCO/LCC content. It does not issue tickets or charge a payment card.

### Retrieve or cancel

```http
GET /api/v1/bookings/{pnr-or-order-id}?source=NDC
POST /api/v1/bookings/{pnr-or-order-id}/cancel?source=NDC
```

Use `source=GDS`, `NDC`, or `LCC`. Cancellation is a real external operation; do not call it as a connectivity test.

## Production notes

- Configure `REDIS_URL`. The in-memory cache does not survive restarts and cannot be shared by replicas.
- Put TLS and authentication in front of the service. `API_KEY` is a minimal service-to-service guard, not end-user identity.
- Never log raw request bodies containing passenger identity or payment data.
- Keep CERT and production credentials/endpoints separate.
- Confirm carrier-specific Secure Flight, SSR, passport, ticketing, and payment requirements before production bookings.
- Use idempotency and persistent audit metadata in the calling system. Do not automatically retry a booking request after an unknown network outcome without first retrieving the PNR/order.

## References

- [Sabre OAuth token guide](https://developer.sabre.com/guide/get-token/get-token)
- [Sabre REST token credentials](https://developer.sabre.com/guide/rest-apis-token-credentials/rest-apis-token-credentials)
- [Create Passenger Name Record 2.5](https://developer.sabre.com/rest-api/create-passenger-name-record/2.5.0/release-notes)
- [Passenger Name Record collection](https://developer.sabre.com/product-collection/passenger-name-record-pnr-collection/v1/index.html)

## Test without Sabre credentials

Unit tests use mocked provider responses and never contact Sabre:

```bash
npm test
```
