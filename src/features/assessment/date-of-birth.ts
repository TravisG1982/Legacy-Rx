/** The assessment and visit payload use a calendar date without a time zone. */
export function dateOfBirthStatus(
  value: string,
  now = new Date(),
): "invalid" | "underage" | "adult" {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return "invalid";
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value)
    return "invalid";
  const today = now.toISOString().slice(0, 10);
  if (value > today) return "invalid";

  // Compare the month/day as a calendar value. In a non-leap year, a Feb 29
  // birthday is treated conservatively as reached on March 1.
  const cutoffYear = String(now.getUTCFullYear() - 18).padStart(4, "0");
  return value <= `${cutoffYear}${today.slice(4)}` ? "adult" : "underage";
}
