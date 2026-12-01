export type Role = 'VOLUNTEER' | 'COORDINATOR' | 'ADMIN';
export type Profile = {
  id: string; role: Role; approved: boolean; email: string;
  firstName: string | null; lastName: string | null; locality: string | null;
  birthDate: string | null; phone: string | null;
};
export type DateSpan = { startsAt: string; endsAt: string };
export type Site = { id: string; name: string; address: string | null };
export type EventRole = { id: string; name: string; tasks?: string | null; available?: boolean; capacity?: number; availableSeats?: number };
export type Shift = DateSpan & { id: string; location: Site; roles: EventRole[]; available: boolean; capacity?: number; availableSeats?: number };
export type PublicEvent = { id: string; title: string; description: string; shifts: Shift[]; available: boolean; demonstration?: boolean };
export type ManagedEvent = { id: string; title: string | null; description: string | null; publishedAt: string | null };
export type Position = { id: string; roleId: string; roleName?: string; used?: boolean; confirmed?: number; reserved?: number; proposed?: number; availableSeats?: number; capacity: number; tasks: string | null; adequacy: object | null; supervision: object | null };
export type ManagedShift = { id: string; locationId: string | null; startsAt: string | null; endsAt: string | null; breaks: DateSpan[]; issues?: string[]; positions: Position[] };
export type EventPlan = ManagedEvent & { locations: Site[]; shifts: ManagedShift[]; coordinators: {accountId: string; revokedAt: string | null; profile?: Pick<Profile, 'firstName' | 'lastName'> | null}[] };
export type VolunteerRole = EventRole & {minimumAge: number; specializedTraining: boolean; supervisionForMinors: boolean; custom?: boolean; retiredAt?: string | null};
export type Placement = {
  id: string; positionId: string; expiresAt: string | null; state: string; reviewIssues: string[];
  shift?: {id: string; startsAt: string | null; endsAt: string | null; location: Site | null};
  role?: EventRole; actions?: ('respond' | 'rejoin' | 'withdraw')[];
};
export type Participation = {
  id: string; eventId: string; accountId: string; createdAt: string; closedAt: string | null;
  placements: Placement[]; event?: {title: string | null}; volunteer?: {firstName: string | null; lastName: string | null; email?: string} | null;
};
export type AttendanceAction = 'CHECK_IN' | 'CHECK_OUT' | 'BREAK_START' | 'BREAK_END';
export type RosterRow = {
  placementId: string; eventId: string; shiftId: string; accountId: string; placementState: string; state: string | null;
  issues: string[]; validatedMilliseconds: number | null; repeatedNoShow: boolean;
  volunteer?: Participation['volunteer']; eventTitle?: string | null; roleName?: string | null;
  shift?: Placement['shift']; actions?: AttendanceAction[]; waitingConfirmation?: boolean;
  shiftStatus?: string; presenceStatus?: string; presenceConfirmed?: boolean; presenceAwaitingConfirmation?: boolean;
};
export type Interval = { id: string; startsAt: string; endsAt: string | null; status: string; breaks: { startsAt: string; endsAt: string | null }[] };
export type Timesheet = Pick<RosterRow, 'placementId' | 'eventId' | 'shiftId' | 'state' | 'issues' | 'validatedMilliseconds'> & {intervals: Interval[]};
export type AttendancePolicy = {onsiteRequired: boolean; checkInBeforeMinutes: number; checkOutAfterMinutes: number};
export type Certificate = {id: string; documentNumber: string; status: string; eventId: string; accountId?: string; issuedAt: string; demonstration: boolean};
export type MediaAsset = {id: string; kind: string; url?: string; altText: string | null; displayOrder?: number; state?: string; publishedAt?: string | null; createdAt?: string};
