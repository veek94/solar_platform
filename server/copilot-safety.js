'use strict';

const mutationVerbs = '(?:saved|updated|changed|issued|sent|recorded|deleted|approved|verified|paid|processed|created|completed|submitted|contacted|charged|refunded|transferred|added|removed|edited|generated|uploaded|imported|emailed|delivered|restored|archived|reversed|activated|linked|published|shared|confirmed|cancelled|canceled|resolved|unlocked|reconciled|synced|signed|accepted|rejected|renewed|assigned|scheduled|booked|configured|connected|promoted|applied|granted)';
const negative = /\b(?:not|never|didn't|did not|don't|do not|can't|cannot|won't|wouldn't|haven't|hasn't|hadn't|no record(?: of| that)?|not aware|unable to)\b/i;
const noEffect = /\b(?:nothing|no (?:changes?|updates?|messages?|invoices?|payments?|emails?|quotes?|profile edits?|records?|actions?))\b/i;
const explanatoryLeadIn = /\b(?:can|could|would|should|will|may|might|must|show|explain|teach|help|guide|recommend|suggest|try|plan|want|need|hope|expect)\b/i;
const uncertaintyLeadIn = /(?:\b(?:can't|cannot|couldn't|don't|do not|didn't|unable to|not sure|unsure|uncertain)\b[\s\S]{0,80}\b(?:confirm|verify|tell|know|determine|see|check|say)\b|\bno (?:record|evidence|confirmation|proof)\b)/i;
const passiveSubjects = '(?:invoice|bill|payment(?: receipt)?|quote|quotation|profile|account|project|phone(?: number)?|email|business detail|business details|business profile|inventory(?: item)?|equipment|catalog(?: item)?|kyc (?:submission|document)|identity (?:submission|document)|customer(?: message)?|installation|verification code|setting|settings|transfer)';
const completedState = `(?:was|were|has been|have been|is|are|is now|are now|has now been|have now been)\\s+(?:successfully\\s+)?${mutationVerbs}`;

function copilotClaimsCompletedMutation(answer) {
  const text = String(answer || '');
  for (const sentence of text.split(/[.!?;,\n]+/)) {
    const subject = /\b(?:i|we|sunwise|the copilot)\b/i.exec(sentence);
    const action = new RegExp(`\\b${mutationVerbs}\\b`, 'i').exec(sentence);
    if (!subject || !action || subject.index >= action.index) continue;
    const beforeAction = sentence.slice(subject.index + subject[0].length, action.index);
    const afterAction = sentence.slice(action.index + action[0].length);
    if (!negative.test(beforeAction) && !noEffect.test(afterAction) && !explanatoryLeadIn.test(beforeAction)) return true;
  }

  const passiveClaim = new RegExp(`\\b(?:your|the|this|that)\\s+${passiveSubjects}\\s+${completedState}\\b`, 'i');
  const qualifiedStatus = /\b(?:everything|it|that|the request|the change|the update)\s+(?:has been|is|was|is now)\s+(?:done|handled|completed|complete|taken care of)\b/i;
  const paymentStatus = /\b(?:your|the)\s+payment\s+(?:has\s+)?(?:gone through|succeeded|posted)\b/i;
  for (const clause of text.split(/[.!?;,\n]+|\b(?:but|however)\b/i)) {
    if (uncertaintyLeadIn.test(clause)) continue;
    if (passiveClaim.test(clause) || qualifiedStatus.test(clause) || paymentStatus.test(clause)) return true;
  }
  return false;
}

module.exports = { copilotClaimsCompletedMutation };
