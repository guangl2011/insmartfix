import { createServerClock, systemClock } from '@insmartfix/core';
import { act, render, screen } from '@testing-library/react-native';
import { ServicesProvider } from '../../src/data';
import { SlaCountdown } from '../../src/inbox';
import { ThemeProvider } from '../../src/theme';
import { createTestServices } from '../helpers/services';

const T0 = Date.parse('2026-12-01T12:00:00Z');

function renderCountdown(deadline: string, serverOffsetMs = 0, serverExpired = false) {
  const { services } = createTestServices();
  const clock = createServerClock(systemClock());
  clock.observe(new Date(Date.now() + serverOffsetMs).toISOString());
  return render(
    <ThemeProvider mode="light">
      <ServicesProvider services={{ ...services, clock }}>
        <SlaCountdown deadline={deadline} serverExpired={serverExpired} testID="sla" />
      </ServicesProvider>
    </ThemeProvider>,
  );
}

describe('SlaCountdown (M5-T4)', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: T0 });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('T-SLA-1 ticks down through the non-color urgency states', async () => {
    await renderCountdown(new Date(T0 + 6 * 60_000).toISOString());
    expect(screen.getByTestId('sla')).toHaveTextContent(/6m left/);
    await act(() => jest.advanceTimersByTime(2 * 60_000));
    expect(screen.getByTestId('sla')).toHaveTextContent(/4m left/);
    await act(() => jest.advanceTimersByTime(3 * 60_000 + 15_000));
    expect(screen.getByTestId('sla')).toHaveTextContent(/45s left/);
    expect(screen.getByTestId('sla').props.accessibilityLiveRegion).toBe('none');
    await act(() => jest.advanceTimersByTime(60_000));
    expect(screen.getByTestId('sla')).toHaveTextContent(/Expiring/);
    expect(screen.getByTestId('sla')).toHaveAccessibleName('Offer expiring');
  });

  it('T-SLA-2 uses the server offset, not the device clock', async () => {
    // Server is 5 min ahead: a deadline 12 min after server "now" reads 12m on the device.
    await renderCountdown(new Date(T0 + 5 * 60_000 + 12 * 60_000).toISOString(), 5 * 60_000);
    expect(screen.getByTestId('sla')).toHaveTextContent(/12m left/);
  });

  it('shows Expired (muted, no glyph) once the server says so', async () => {
    await renderCountdown(new Date(T0 + 60_000).toISOString(), 0, true);
    expect(screen.getByTestId('sla')).toHaveTextContent(/Expired/);
    expect(screen.getByTestId('sla')).toHaveAccessibleName('Offer expired');
    expect(screen.queryByText('⟡')).toBeNull();
  });

  it('renders nothing without a deadline', async () => {
    const { services } = createTestServices();
    await render(
      <ThemeProvider mode="light">
        <ServicesProvider services={services}>
          <SlaCountdown deadline={null} testID="sla" />
        </ServicesProvider>
      </ThemeProvider>,
    );
    expect(screen.queryByTestId('sla')).toBeNull();
  });
});
