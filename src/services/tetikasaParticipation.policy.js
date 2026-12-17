// RF-TET-001: eligibility is derived, never a second persisted project status.
export function isTetikasaOpenToParticipation(statutCode, clotureEtat = 'OUVERT') {
  return statutCode === "MISOKATRA" && clotureEtat !== "CLOTURE";
}

// Future write circuits must pass the current status read from the database
// inside their transaction, never a status supplied by the browser.
export function assertTetikasaOpenToParticipation(statutCode, clotureEtat = 'OUVERT') {
  if (!isTetikasaOpenToParticipation(statutCode, clotureEtat)) {
    throw Object.assign(new Error("Ce projet n'est pas ouvert aux participations."), {
      code: "TETIKASA_PARTICIPATION_CLOSED", status: 409,
    });
  }
}
