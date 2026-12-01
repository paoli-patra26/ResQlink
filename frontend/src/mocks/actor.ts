/**
 * DEMO ONLY. The signed-in demo persona, so the demo services can refuse actions the way the
 * backend must (e.g. an unverified rescuer accepting a case). This is NOT security: anything in
 * the browser can be changed. Real enforcement belongs to the API (see docs/FRONTEND_NOTES.md).
 */
import type { CurrentUser } from '@/types/domain';

let actor: CurrentUser | null = null;
export const setDemoActor = (u: CurrentUser | null) => {
  actor = u;
};
export const demoActor = () => actor;

export class PermissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermissionError';
  }
}

export const isAdmin = (u = actor) => u?.role === 'admin';
export const isVerifiedRescuer = (u = actor) => u?.role === 'rescuer' && u.verification === 'verified';
