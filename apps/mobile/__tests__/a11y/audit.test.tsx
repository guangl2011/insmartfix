/**
 * M6-T2 (mobile half): the screen-reader label audit and the 44 pt / 16 pt measurement run over
 * every screen state, with the countdown, pills and risk labels asserted explicitly.
 * T-A11Y-2 (countdown, pills, risk labels), T-ERGO-1 (every screen).
 */
import { WO } from '@insmartfix/contracts/mocks';
import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { ergonomicsViolations } from '../helpers/ergo';
import { unnamedA11yElements } from '../helpers/a11y';
import { appRoutes } from '../helpers/router';
import { createTestServices } from '../helpers/services';
import { seedSession } from '../helpers/session';

jest.setTimeout(30000);

async function open(url: string, signedIn = true) {
  const t = createTestServices();
  if (signedIn) seedSession(t.mock);
  await renderRouter(appRoutes(t.services), { initialUrl: url });
  return t;
}
const audit = () => {
  expect(unnamedA11yElements(screen.container)).toEqual([]);
  expect(ergonomicsViolations(screen.container)).toEqual([]);
};

describe('a11y and ergonomics audit (M6-T2)', () => {
  it('T-ERGO-1 login', async () => {
    await open('/', false);
    await screen.findByTestId('login-screen');
    audit();
  });

  it('T-A11Y-2 inbox: countdown, pills and risk carry labels; T-ERGO-1', async () => {
    await open('/inbox');
    await screen.findByTestId(`offer-${WO.rtu12m}`);
    audit();
    expect(screen.getByTestId(`offer-${WO.rtu12m}-sla`)).toHaveAccessibleName(
      /^Time to accept: \d+ minutes? left$/,
    );
    expect(screen.getByTestId(`offer-${WO.arrived}-stage`)).toHaveAccessibleName(/^Status: /);
    expect(screen.getAllByLabelText(/^Failure risk: /).length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText(/^Health score \d+ of 100, /).length).toBeGreaterThan(0);
  });

  it('T-ERGO-1 decline sheet', async () => {
    await open('/inbox');
    await fireEvent.press(await screen.findByTestId(`offer-${WO.ahu4m}-decline`));
    await screen.findByTestId('decline-sheet');
    audit();
  });

  it('T-A11Y-2 work-order detail', async () => {
    await open(`/jobs/${WO.rtu12m}`);
    await screen.findByTestId('detail-header');
    audit();
    expect(screen.getByTestId('detail-sla')).toHaveAccessibleName(/^Time to accept/);
  });

  it('T-ERGO-1 account and the sign-out sheet', async () => {
    await open('/account');
    await screen.findByTestId('account-screen');
    audit();
    await fireEvent.press(screen.getByTestId('account-sign-out'));
    await screen.findByTestId('signout-sheet');
    audit();
  });

  it('T-ERGO-1 completion form with a part row', async () => {
    await open(`/jobs/${WO.arrived}/complete`);
    await screen.findByTestId('completion-form');
    await fireEvent.press(screen.getByTestId('add-part'));
    audit();
  });
});
