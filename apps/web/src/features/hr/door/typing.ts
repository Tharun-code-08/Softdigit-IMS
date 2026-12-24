let typed = false;

/** Whether something was typed or chosen on the page that is lost when the page is closed. */
export const hasTyped = () => typed;
export const forgetTyping = () => { typed = false; };

/** What stands outside a form or a table, such as a search or a filter, is in the address of the page. */
export function noteTyping(field: Element | null) {
  if (field?.closest('form, table')) typed = true;
}
