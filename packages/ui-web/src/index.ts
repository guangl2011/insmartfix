/**
 * @insmartfix/ui-web — the web component kit (design §7.4).
 * HealthScore and RiskBadge are the only status-color consumers (NFR-4, lint-enforced).
 * The Tailwind preset is `@insmartfix/ui-web/tailwind-preset`.
 */
export { AcceptDeclineActions, type AcceptDeclineActionsProps } from './AcceptDeclineActions';
export { Banner, type BannerProps } from './Banner';
export { Button, type ButtonProps, type ButtonVariant } from './Button';
export { cx, focusRing } from './cx';
export {
  DECLINE_REASONS,
  DeclineSheet,
  type DeclineReason,
  type DeclineSheetProps,
} from './DeclineSheet';
export { COMPLETION_ERROR_IDS, CompletionForm, type CompletionFormProps } from './CompletionForm';
export { DecisionSummaryCard, type DecisionSummaryCardProps } from './DecisionSummaryCard';
export { ageLabel, percent } from './format';
export { EmptyState, type EmptyStateProps } from './EmptyState';
export { ErrorState, type ErrorStateProps } from './ErrorState';
export {
  FAILURE_CODES_OFFLINE,
  FailureCodePicker,
  type FailureCodePickerProps,
} from './FailureCodePicker';
export { HealthScore, type HealthScoreProps } from './HealthScore';
export { LifecycleTracker, type LifecycleTrackerProps } from './LifecycleTracker';
export { matchLabel, OfferCard, type OfferCardProps } from './OfferCard';
export {
  NO_HISTORY_COPY,
  NoHistoryPanel,
  PreDiagnosticPacket,
  type PreDiagnosticPacketProps,
} from './PreDiagnosticPacket';
export { PhotoPicker, type PhotoPickerProps, type PickerPhoto } from './PhotoPicker';
export { RiskBadge, riskLabel, type RiskBadgeProps } from './RiskBadge';
export { Sheet, type SheetProps } from './Sheet';
export { Skeleton, SkeletonList, type SkeletonListProps, type SkeletonProps } from './Skeleton';
export { SlaCountdown, type SlaCountdownProps } from './SlaCountdown';
export { Spinner } from './Spinner';
export { StickyActionBar, type StickyActionBarProps } from './StickyActionBar';
export {
  DISPATCH_LABELS,
  StatusChip,
  dispatchLabel,
  type ChipTone,
  type DispatchLabelKey,
  type StatusChipProps,
} from './StatusChip';
export { UNDO_WINDOW_MS, UndoNotice, type UndoNoticeProps } from './UndoNotice';
export { TOAST_MS, Toast, type ToastProps } from './Toast';
