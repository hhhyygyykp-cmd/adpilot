import "server-only";

import { sql } from "./db";

export const PAID_GENERATION_APPROVAL_REQUIRED = "An AdPilot administrator must approve your account for paid generation.";

export class PaidGenerationApprovalRequired extends Error {
  constructor() {
    super(PAID_GENERATION_APPROVAL_REQUIRED);
  }
}

export async function hasPaidGenerationApproval(customerId: string): Promise<boolean> {
  const [customer] = await sql<{ paid_generation_approved: boolean }>(
    "select paid_generation_approved from customers where id = $1",
    [customerId],
  );
  return customer?.paid_generation_approved === true;
}
