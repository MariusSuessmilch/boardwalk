import type { BoardIdentity, BoardRole } from '../../sync'

/** Staff = Trainer und Freelancer. Die Rolle kommt vom Server (whoami), nie aus Client-Annahmen. */
export function isStaffRole(role: BoardRole | null | undefined): boolean {
	return role === 'trainer' || role === 'freelancer'
}

export function isStaffIdentity(me: BoardIdentity | null | undefined): boolean {
	return isStaffRole(me?.role)
}
