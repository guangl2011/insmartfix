import { handleLogout } from '@/src/server/proxy';

export const dynamic = 'force-dynamic';

export const POST = (request: Request) => handleLogout(request);
