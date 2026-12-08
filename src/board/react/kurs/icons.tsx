import { icon } from '../chrome/icons'

export const EyeIcon = () =>
	icon(
		<>
			<path d="M1.8 10 C4 5.8 6.8 4 10 4 C13.2 4 16 5.8 18.2 10 C16 14.2 13.2 16 10 16 C6.8 16 4 14.2 1.8 10 Z" />
			<circle cx="10" cy="10" r="2.6" />
		</>,
	)

export const EyeOffIcon = ({ size }: { size?: number }) =>
	icon(
		<>
			<path d="M7.6 4.5 C8.4 4.2 9.2 4 10 4 C13.2 4 16 5.8 18.2 10 C17.5 11.3 16.7 12.4 15.8 13.3 M12.3 15.6 C11.6 15.9 10.8 16 10 16 C6.8 16 4 14.2 1.8 10 C2.6 8.4 3.6 7.2 4.7 6.2" />
			<path d="M8.2 8.2 A2.6 2.6 0 0 0 11.8 11.8" />
			<path d="M3 3 L17 17" />
		</>,
		size,
	)

/** Timer: Stoppuhr (Krone mit Steg), gleiches Maß wie die übrigen Panel-Icons */
export const ClockIcon = () =>
	icon(
		<>
			<circle cx="10" cy="11.2" r="6.3" />
			<path d="M10 8 V11.2 L12.2 12.6 M8 2.6 H12 M10 2.6 V4.9 M15.2 5.4 L16.3 4.3" />
		</>,
	)

export const PlayIcon = () => icon(<path d="M6.5 4.5 L15 10 L6.5 15.5 Z" fill="currentColor" />, 16)

export const PauseIcon = () =>
	icon(
		<>
			<path d="M7 4.5 V15.5 M13 4.5 V15.5" strokeWidth="2.4" />
		</>,
		16,
	)

export const ResetIcon = () =>
	icon(
		<>
			<path d="M4.5 10 A5.5 5.5 0 1 0 6.2 6" />
			<path d="M4 3.5 V7 H7.5" />
		</>,
	)

export const ChevronIcon = () => icon(<path d="M5.5 8 L10 12.5 L14.5 8" />, 14)

export const FollowIcon = () =>
	icon(
		<>
			<circle cx="10" cy="10" r="2.2" />
			<path d="M5.6 5.6 A6.2 6.2 0 0 0 5.6 14.4 M14.4 5.6 A6.2 6.2 0 0 1 14.4 14.4" />
		</>,
	)

export const PeopleIcon = () =>
	icon(
		<>
			<circle cx="7.5" cy="7" r="2.8" />
			<path d="M2.5 16 C2.8 12.8 4.8 11.2 7.5 11.2 C10.2 11.2 12.2 12.8 12.5 16" />
			<path d="M13 4.6 A2.6 2.6 0 0 1 13 9.6 M14.6 11.6 C16.3 12.2 17.3 13.7 17.5 16" />
		</>,
	)
