// What src/queue-worker.mjs and src/contribution.mjs answer to a contribution, beside the problems of form.js. The queue stores
// the English text, and the page shows it in its language.

export const ANSWERS = {
  error: "It could not be used because of an error on my side.",
  unreadable: "The data cannot be read. Load the page again and send it once more.",
  licence: "The text of the licence has changed. Load the page again and send it once more.",
  banned: "This account cannot send contributions.",
  closed: "A person has closed it.",
  deleted: "A person has deleted it.",
  sameLaunch: "The published launch has these values already.",
  sameLanding: "The published landing place has these values already.",
  textGone: "The original text has changed or is gone since the page was opened, so the translation cannot be used.",
  noTranslation: "The text has no published translation into this language that could be corrected.",
  sameTranslation: "The published translation has these words already.",
};
