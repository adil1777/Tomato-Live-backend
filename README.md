# Tomato Live — Order Dispatch & Real-Time Tracking Backend

A scalable, concurrency-safe food delivery backend built with **NestJS, TypeScript, PostgreSQL, Redis, and BullMQ**.

Tomato Live is designed to coordinate food orders, restaurant status updates, rider allocation, payment events, and real-time customer tracking. The system prioritizes correctness under concurrent requests, asynchronous processing, and reliable order-state transitions.

---

## Table of Contents

- [Overview](#overview)
- [Key Features](#key-features)
- [Technology Stack](#technology-stack)
- [Architecture](#architecture)
- [Order Lifecycle](#order-lifecycle)
- [Dispatch and Concurrency Strategy](#dispatch-and-concurrency-strategy)
- [Data Storage](#data-storage)
- [API Reference](#api-reference)
- [Getting Started](#getting-started)
- [Environment Configuration](#environment-configuration)
- [Running the Application](#running-the-application)
- [Testing](#testing)
- [Evaluation Support](#evaluation-support)
- [Deployment](#deployment)
- [Feature Status](#feature-status)
- [Engineering Trade-offs](#engineering-trade-offs)
- [AI Usage Disclosure](#ai-usage-disclosure)

---

## Overview

Tomato Live addresses a food delivery dispatch problem with the following requirements:

- Support approximately **50,000 orders per day** in a single city.
- Assign the nearest eligible rider when an order becomes ready.
- Prevent an order from being assigned to multiple riders.
- Never exceed a rider's delivery capacity.
- Automatically handle expired rider offers and retry assignment.
- Ingest rider location updates every five seconds.
- Provide customers with real-time order and rider tracking.

The application uses a modular monolith architecture: independently organized NestJS modules run as one deployable application.

Dispatch operations are processed asynchronously rather than blocking order-related HTTP requests.

---

## Key Features

### Authentication and Authorization
- JWT-based authentication.
- Role-based access control.
- Access-token and refresh-token workflows.
- Hashed refresh-token storage.
- Session revocation and logout.
- Request validation and centralized error handling.

### Order Management
- Idempotent order creation using `Idempotency-Key`.
- Explicit order lifecycle and transition validation.
- Order status management.
- Order and order-item persistence.
- Protection against invalid state transitions.

### Rider Location and Dispatch
- Redis GEO-based rider proximity lookup.
- Rider availability and location tracking.
- Stale rider detection using a 60-second timeout.
- Asynchronous dispatch through BullMQ.
- Time-limited rider offers.
- Offer expiration and reassignment.
- Rider capacity validation.

### Reliable Event Processing
- Transactional outbox pattern.
- PostgreSQL-backed event persistence.
- Batched event claiming.
- `FOR UPDATE SKIP LOCKED` for concurrent workers.
- Retry tracking and failed-event handling.

### Payments
- Signed payment webhook verification.
- HMAC-SHA256 signature validation.
- Webhook event deduplication.
- Payment event processing.

### Real-Time Tracking
- Server-Sent Events (SSE).
- Live order tracking updates.
- Rider location and order status updates.

---

## Technology Stack

| Component | Technology |
|---|---|
| Runtime | Node.js |
| Language | TypeScript |
| Backend Framework | NestJS |
| Database | PostgreSQL |
| ORM | Prisma |
| Cache and Geospatial Search | Redis |
| Background Jobs | BullMQ |
| Real-Time Communication | Server-Sent Events |
| Authentication | JWT |
| API Documentation | Swagger / OpenAPI |
| Validation | Joi and NestJS validation |
| Testing | Vitest |
| Containerization | Docker Compose |

---

## Architecture

The application follows a modular monolith architecture with asynchronous background processing.

### High-Level Architecture

```mermaid
flowchart TB
    Client[Customer / Restaurant / Rider]
    API[NestJS API]
    Auth[Authentication Module]
    Orders[Orders Module]
    Dispatch[Dispatch Module]
    Location[Location Module]
    Payment[Payments Module]
    Outbox[Outbox Module]
    Queue[BullMQ / Redis]
    Worker[Dispatch Worker]
    DB[(PostgreSQL)]
    GEO[(Redis GEO)]
    SSE[SSE Tracking Gateway]

    Client --> API
    API --> Auth
    API --> Orders
    API --> Location
    API --> Payment

    Orders --> DB
    Orders --> Outbox
    Outbox --> DB

    Dispatch --> Queue
    Queue --> Worker
    Worker --> DB
    Worker --> GEO

    Location --> GEO
    Location --> SSE
    Worker --> SSE
    SSE --> Client
```

### Module Responsibilities

| Module | Responsibility |
|---|---|
| Auth | Authentication, JWT, sessions and roles |
| Orders | Order creation, retrieval and lifecycle |
| Dispatch | Rider selection, offers and assignment |
| Riders | Rider availability, capacity and offers |
| Location | Rider location ingestion and geospatial queries |
| Payments | Payment webhook verification and processing |
| Outbox | Reliable event persistence and processing |
| Notifications | User notification management |
| Tracking | Real-time tracking using SSE |
| Evaluation | Controlled test-actor generation |

---

## Order Lifecycle

```mermaid
stateDiagram-v2
    [*] --> PLACED
    PLACED --> ACCEPTED
    ACCEPTED --> READY
    READY --> PICKED_UP
    PICKED_UP --> DELIVERED

    PLACED --> CANCELLED
    ACCEPTED --> CANCELLED
    READY --> CANCELLED
```

Order transitions are validated by the backend. Invalid transitions are rejected instead of silently modifying the order state.

Payment success is handled through a signed webhook. The order must not be treated as accepted before successful payment processing.

---

## Dispatch and Concurrency Strategy

The dispatch workflow is designed to keep rider allocation out of the synchronous HTTP request lifecycle.

### Dispatch Flow

1. The restaurant marks an order as ready.
2. The application creates or persists the dispatch event.
3. A background job is queued.
4. The dispatch worker searches for nearby eligible riders.
5. The closest eligible rider receives an offer.
6. The rider has a limited time to accept.
7. If the offer expires, another eligible rider can be considered.
8. A successful assignment updates the order and rider state.

### Preventing Duplicate Assignments

The implementation combines database transactions, row-level locking, and rider-capacity validation.

Important safeguards include:

- PostgreSQL transactions for related state changes.
- Row-level locking where concurrent workers claim events.
- `FOR UPDATE SKIP LOCKED` for outbox event claiming.
- Rider capacity constraints.
- Atomic updates to assignment-related records.
- Offer status and expiration checks.

The database is treated as the source of truth for persistent order and assignment state. Redis is used for fast geospatial lookups and transient operational data.

### Handling Expired Offers

Expired offers are not treated as successful assignments. The dispatch workflow can retry with another eligible rider, subject to the order's current state and rider availability.

---

## Data Storage

### PostgreSQL

PostgreSQL stores durable application data, including:

- Users and authentication sessions.
- Customers, restaurants and riders.
- Orders and order items.
- Payments and webhook events.
- Rider offers.
- Rider location history.
- Order events.
- Idempotency records.
- Outbox events.
- Notifications.

Prisma manages schema definitions, database migrations, and application-level database operations.

### Redis

Redis is used for:

- Rider GEO indexing.
- Fast proximity searches.
- Recent rider location data.
- Rider location freshness and expiry.
- BullMQ job processing and queue coordination.
- Real-time event distribution where configured.

PostgreSQL remains the durable source of truth; Redis data can be rebuilt or refreshed from persistent state where applicable.

---

## API Reference

Base URL:

```text
/api
```

Swagger documentation:

```text
/docs
```

### Authentication

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/auth/register` | Register an account |
| POST | `/api/auth/login` | Authenticate |
| POST | `/api/auth/refresh` | Refresh access token |
| POST | `/api/auth/logout` | Revoke session |
| GET | `/api/auth/me` | Get authenticated user |

### Orders

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/orders` | Create an order |
| POST | `/api/orders/:id/status` | Update order status |
| GET | `/api/orders/:id` | Retrieve order |
| GET | `/api/orders/:id/track` | Get tracking information |
| GET | `/api/orders/:id/track/stream` | Subscribe to SSE updates |

Order creation requires an `Idempotency-Key` header.

Example:

```http
POST /api/orders
Authorization: Bearer <access_token>
Idempotency-Key: unique-request-key
Content-Type: application/json
```

### Riders

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/riders/:id/location` | Submit rider location |
| GET | `/api/riders/:id/location` | Retrieve rider location |
| GET | `/api/riders/:id/offers` | Retrieve rider offers |
| POST | `/api/riders/:id/offers/:offerId/accept` | Accept an offer |
| POST | `/api/riders/:id/offers/:offerId/reject` | Reject an offer |

### Payments

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/payments/webhook` | Process signed payment webhook |

Webhook requests require an `X-Signature` header.

### Notifications

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/notifications` | Retrieve notifications |
| GET | `/api/notifications/unread-count` | Get unread count |
| POST | `/api/notifications/:id/read` | Mark notification as read |

### Evaluation

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/eval/actors` | Generate evaluation actors |

The evaluation endpoint is controlled by the `ENABLE_EVAL_ACTORS` configuration flag.

For exact request and response schemas, authentication requirements, and status codes, refer to Swagger.

---

## Getting Started

### Prerequisites

Install the following:

- Node.js 24 or a compatible supported runtime.
- npm.
- Docker and Docker Compose.
- Git.

### 1. Clone the Repository

```bash
git clone https://github.com/adil1777/Tomato-Live-backend.git
cd Tomato-Live-backend
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment Variables

```bash
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Update `.env` with your local configuration.

### 4. Start Infrastructure

```bash
docker compose up -d
```

This starts the PostgreSQL and Redis services.

### 5. Generate Prisma Client

```bash
npx prisma generate
```

### 6. Apply Database Migrations

For a fresh development database:

```bash
npx prisma migrate deploy
```

For creating new development migrations, use:

```bash
npx prisma migrate dev
```

### 7. Start the Application

Development:

```bash
npm run start:dev
```

Production build:

```bash
npm run build
npm run start:prod
```

The API is available at:

```text
http://localhost:3000/api
```

Swagger:

```text
http://localhost:3000/docs
```

---

## Environment Configuration

Create a `.env` file using the following template.

### `.env.example`

```env
# Application
NODE_ENV=development
PORT=3000

# PostgreSQL
DATABASE_URL=postgresql://tomato_user:YOUR_PASSWORD@localhost:5432/tomato_live

# Redis - local configuration
REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_PASSWORD=YOUR_REDIS_PASSWORD

# Alternatively, configure a managed Redis service
# REDIS_URL=rediss://YOUR_REDIS_CONNECTION_URL

# Authentication
JWT_ACCESS_SECRET=REPLACE_WITH_A_SECURE_RANDOM_SECRET
JWT_REFRESH_SECRET=REPLACE_WITH_A_DIFFERENT_SECURE_RANDOM_SECRET

# Payment webhook
PAYMENT_WEBHOOK_SECRET=REPLACE_WITH_WEBHOOK_SECRET

# Evaluation
ENABLE_EVAL_ACTORS=false
```

**Security notes:**

- Never commit `.env` or production credentials.
- Use separate secrets for access and refresh tokens.
- Use managed secret storage for production deployments.
- Use TLS-enabled connections for managed database and Redis services where supported.
- Rotate any credential that has been exposed.

---

## Testing

The project uses Vitest for automated tests.

Run unit tests:

```bash
npm run test
```

Run tests in watch mode:

```bash
npm run test:watch
```

Run end-to-end tests:

```bash
npm run test:e2e
```

Run tests with coverage, if configured:

```bash
npm run test:cov
```

Important scenarios to validate:

- Authentication and role authorization.
- Duplicate order creation with the same idempotency key.
- Invalid order state transitions.
- Rider capacity enforcement.
- Concurrent rider assignment attempts.
- Offer acceptance and expiration.
- Stale rider location handling.
- Payment webhook signature verification.
- Duplicate webhook delivery.
- Outbox event retries and recovery.
- SSE tracking updates.

Only report tests as passing when they have actually been executed successfully.

---

## Evaluation Support

The project includes a controlled actor-generation endpoint for automated evaluation.

Enable it through:

```env
ENABLE_EVAL_ACTORS=true
```

Endpoint:

```http
POST /api/eval/actors
Content-Type: application/json
```

Example request:

```json
{
  "riders": 10,
  "restaurants": 2,
  "customers": 10,
  "near": {
    "lat": 28.6139,
    "lng": 77.2090
  },
  "rider_capacity": 2
}
```

The endpoint generates evaluation actors and returns their identifiers and authentication tokens.

Use the returned tokens for subsequent API requests. Do not use hardcoded production credentials for evaluation.

Disable actor generation in environments where it is not required.

---

## Deployment

The backend is deployed on Render.

**Production API:**

https://tomato-llve-api-backend.onrender.com

**Health Check:**

https://tomato-llve-api-backend.onrender.com/api/health

**Swagger Documentation:**

https://tomato-llve-api-backend.onrender.com/docs

The production environment uses managed PostgreSQL and Redis-compatible infrastructure.

Required production configuration includes:

- Production database connection.
- Managed Redis connection.
- JWT secrets.
- Payment webhook secret.
- Evaluation flag configuration.
- Database migrations applied before application startup.

The deployment must retain access to its database and Redis services for background dispatch and tracking functionality.

---

## Feature Status

| Feature | Status |
|---|---|
| JWT authentication and role-based access | Implemented |
| Refresh-token session management | Implemented |
| Idempotent order creation | Implemented |
| Order lifecycle management | Implemented |
| Redis GEO rider location | Implemented |
| Background dispatch using BullMQ | Implemented |
| Rider offers and expiration handling | Implemented |
| Rider capacity constraints | Implemented |
| Transactional outbox processing | Implemented |
| Payment webhook verification | Implemented |
| SSE tracking | Implemented |
| Notifications | Implemented |
| AI-powered support endpoint | Verify implementation |
| Load testing at 50,000 orders/day | Not yet benchmarked |

Feature status describes implementation, not independently verified production performance. Update this table after the final test run.

---

## Engineering Trade-offs

### Modular Monolith Instead of Microservices

A modular monolith keeps deployment and operational complexity manageable while maintaining clear module boundaries. It also allows transactional operations within a single application and database.

### PostgreSQL for Durable State

Orders, assignments, payment records, and event history require durable consistency. PostgreSQL is used as the primary source of truth.

### Redis for Fast Geospatial Queries

Rider proximity searches need low-latency access. Redis GEO provides an efficient way to locate nearby riders without repeatedly scanning the full rider table.

### BullMQ for Asynchronous Dispatch

Dispatch processing can take longer than a typical HTTP request. A queue allows independent workers to process jobs, retry failures, and handle bursts of incoming orders.

### Transactional Outbox

Writing business state and publishing an event to an external queue are not one atomic operation. The outbox pattern persists events in PostgreSQL so that a worker can publish them reliably.

### SSE for Customer Tracking

SSE is suitable for server-to-client live updates and simpler to operate than a bidirectional WebSocket connection when customers mainly receive tracking information.

---

## AI Usage Disclosure

AI tools were used as development assistance for:

- Discussing architecture and design trade-offs.
- Reviewing implementation approaches.
- Debugging TypeScript, NestJS, Prisma, Redis, and deployment issues.
- Improving documentation and identifying edge cases.

The implementation was developed and integrated manually using VS Code. AI-generated suggestions were reviewed, tested, and adapted before being incorporated.

No claim of independently generated or fully autonomous implementation is made. The developer is responsible for understanding and explaining the submitted code.

---

## Author

**Mohd Adil**

Backend / Software Developer

- GitHub: https://github.com/adil1777
- Project: Tomato Live — Order Dispatch & Real-Time Tracking Backend

---

**Built with a focus on correctness, concurrency safety, reliability, and maintainable backend architecture.**
