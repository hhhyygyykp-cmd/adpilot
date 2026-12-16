import "server-only";

export const PAID_GENERATION_APPROVAL_REQUIRED = "An AdPilot administrator must approve your account for paid generation.";

export class PaidGenerationApprovalRequired extends Error {
  constructor() {
    super(PAID_GENERATION_APPROVAL_REQUIRED);
  }
}

/** Every signed-in customer can generate. The stored flag no longer blocks an account. */
export async function hasPaidGenerationApproval(_customerId: string): Promise<boolean> {
  return Boolean(_customerId);
}
