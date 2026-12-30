// What src/queue-worker.mjs and src/contribution.mjs answer to a contribution, beside the problems of form.js. The queue stores
// the English text, and the page shows it in its language.

export const ANSWERS = {
  error: "It could not be used because of an error on our side.",
  unreadable: "The data cannot be read. Load the page again and send it once more.",
  licence: "The text of the licence has changed. Load the page again and send it once more.",
  banned: "This account cannot send contributions.",
  closed: "A person has closed it.",
  deleted: "A person has deleted it.",
  sameLaunch: "The published launch has these values already.",
  sameLanding: "The published landing place has these values already.",
};
