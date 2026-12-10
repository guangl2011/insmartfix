import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { axeViolations } from '../../test/axe';
import { BAD_CREDENTIALS, LoginForm, NETWORK_ERROR, RATE_LIMITED } from './LoginForm';

const replace = vi.fn();
const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace, refresh }) }));

const URL_ = 'http://app.test/api/auth/login';
const requests: unknown[] = [];
const server = setupServer(
  http.post(URL_, async ({ request }) => {
    const body = (await request.json()) as { email: string; password: string };
    requests.push(body);
    if (body.password === 'wrong-password')
      return HttpResponse.json(
        { error: { code: 'INVALID_CREDENTIALS', message: 'x' } },
        { status: 401 },
      );
    return HttpResponse.json({ user: { name: 'Marco Rossi' } });
  }),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  requests.length = 0;
  replace.mockClear();
  refresh.mockClear();
});
afterAll(() => server.close());

const setup = () => {
  const user = userEvent.setup();
  const view = render(<LoginForm endpoint={URL_} />);
  const email = screen.getByLabelText('Email');
  const password = screen.getByLabelText('Password');
  const button = screen.getByRole('button', { name: 'Sign in' });
  return { user, view, email, password, button };
};

describe('Login (FR-1.1, FR-1.5)', () => {
  it('FR-1.5: Sign in is enabled only when both fields are non-empty', async () => {
    const { user, email, password, button } = setup();
    expect(button).toBeDisabled();
    await user.type(email, 'marco@test.insmart.ai');
    expect(button).toBeDisabled();
    await user.type(password, 'pw');
    expect(button).toBeEnabled();
    await user.clear(email);
    expect(button).toBeDisabled();
    await user.type(email, '   ');
    expect(button).toBeDisabled(); // whitespace is not an email
  });

  it('T-AUTH-1: valid credentials sign in and land on /inbox, with no token in the page', async () => {
    const { user, email, password, button } = setup();
    await user.type(email, ' marco@test.insmart.ai ');
    await user.type(password, 'pw');
    await user.click(button);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/inbox'));
    expect(refresh).toHaveBeenCalled();
    expect(requests).toEqual([{ email: 'marco@test.insmart.ai', password: 'pw' }]);
    expect(document.body.innerHTML).not.toMatch(/access_token|mock\./);
  });

  it('FR-1.5: while submitting the form is disabled with a spinner and aria-busy', async () => {
    let release!: () => void;
    server.use(
      http.post(URL_, async () => {
        await new Promise<void>((r) => (release = r));
        return HttpResponse.json({ user: {} });
      }),
    );
    const { user, email, password, button } = setup();
    await user.type(email, 'a@b.co');
    await user.type(password, 'pw');
    await user.click(button);
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveTextContent('Signing in…');
    expect(email).toBeDisabled();
    expect(password).toBeDisabled();
    release();
    await waitFor(() => expect(replace).toHaveBeenCalled());
  });

  it('T-AUTH-2: bad credentials show the inline message and keep the fields', async () => {
    const { user, email, password, button } = setup();
    await user.type(email, 'marco@test.insmart.ai');
    await user.type(password, 'wrong-password');
    await user.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent(BAD_CREDENTIALS);
    expect(BAD_CREDENTIALS).toBe('Email or password is incorrect');
    expect(email).toHaveValue('marco@test.insmart.ai');
    expect(password).toHaveValue('wrong-password');
    // Both fields point at the message and are marked invalid (WCAG 3.3.1).
    for (const field of [email, password]) {
      expect(field).toHaveAttribute('aria-invalid', 'true');
      expect(field.getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id);
    }
    expect(email).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    expect(replace).not.toHaveBeenCalled();
    expect(screen.queryByTestId('retry')).not.toBeInTheDocument();
  });

  it('T-AUTH-3: a network failure shows the connection message and Retry works', async () => {
    server.use(http.post(URL_, () => HttpResponse.error()));
    const { user, email, password, button } = setup();
    await user.type(email, 'marco@test.insmart.ai');
    await user.type(password, 'pw');
    await user.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent(NETWORK_ERROR);
    expect(NETWORK_ERROR).toBe("Can't reach InsmartFix. Check your connection and try again.");
    expect(email).toHaveValue('marco@test.insmart.ai');
    expect(replace).not.toHaveBeenCalled();

    server.resetHandlers(); // the network is back: the default handler answers 200
    await user.click(screen.getByTestId('retry'));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/inbox'));
    expect(requests).toHaveLength(1);
  });

  it('a 5xx from the BFF counts as a network failure; a 429 says to wait', async () => {
    server.use(http.post(URL_, () => new HttpResponse(null, { status: 502 })));
    const a = setup();
    await a.user.type(a.email, 'a@b.co');
    await a.user.type(a.password, 'pw');
    await a.user.click(a.button);
    expect(await screen.findByRole('alert')).toHaveTextContent(NETWORK_ERROR);
    a.view.unmount();

    server.use(http.post(URL_, () => new HttpResponse(null, { status: 429 })));
    const b = setup();
    await b.user.type(b.email, 'a@b.co');
    await b.user.type(b.password, 'pw');
    await b.user.click(b.button);
    expect(await screen.findByRole('alert')).toHaveTextContent(RATE_LIMITED);
  });

  it('T-A11Y-1: labeled fields, correct autocomplete, axe clean in every state', async () => {
    const { user, view, email, password } = setup();
    expect(email).toHaveAttribute('autocomplete', 'username');
    expect(password).toHaveAttribute('autocomplete', 'current-password');
    expect(await axeViolations(view.container)).toEqual([]);
    await user.type(email, 'a@b.co');
    await user.type(password, 'wrong-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('alert');
    expect(await axeViolations(view.container)).toEqual([]);
  });

  it('T-AUTH-4: without JS the form posts, so a password can never land in the URL', () => {
    const { view } = setup();
    expect(view.container.querySelector('form')).toHaveAttribute('method', 'post');
  });

  it('T-A11Y-1: control borders use the >= 3:1 input token, not the decorative one', () => {
    setup();
    for (const el of [screen.getByLabelText('Email'), screen.getByLabelText('Password')]) {
      expect(el).toHaveClass('border-border-input');
      expect(el).not.toHaveClass('border-border-strong');
      expect(el.className).not.toMatch(/placeholder/);
    }
  });

  it('T-ERGO-1: the fields and the button are at least 44 px tall', () => {
    setup();
    for (const el of [screen.getByLabelText('Email'), screen.getByLabelText('Password')])
      expect(el.className).toMatch(/min-h-button/);
    expect(screen.getByRole('button', { name: 'Sign in' }).className).toMatch(/min-h-button/);
  });
});
