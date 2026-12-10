import { handleProxy } from '@/src/server/proxy';

export const dynamic = 'force-dynamic';

// Every other method (PUT, PATCH, DELETE, OPTIONS) has no handler, so Next answers 405.
export const GET = (request: Request) => handleProxy(request);
export const POST = (request: Request) => handleProxy(request);
