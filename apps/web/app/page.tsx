import { redirect } from 'next/navigation';

/** The app opens on the Inbox; the middleware sends signed-out visitors on to /login. */
export default function RootPage() {
  redirect('/inbox');
}
