import { filled, metaName, readTemplateText } from './template-text';

describe('the words of a template', () => {
  it('numbers the blanks in the order they come, the same one once', () => {
    expect(readTemplateText('Hello {{name}}, we deliver on {{ date }}. Bye {{name}}!')).toEqual({ body: 'Hello {{1}}, we deliver on {{2}}. Bye {{1}}!', variables: ['name', 'date'] });
    expect(filled('Hello {{1}}, on {{2}}.', ['Ravi', 'Friday'])).toBe('Hello Ravi, on Friday.');
  });
  it('says what WhatsApp would refuse', () => {
    for (const bad of ['{{name}} hello', 'hello {{name}}', 'a {{x}} {{y}} b', 'a {x} b']) expect(readTemplateText(bad)).toHaveProperty('problem');
  });
  it('makes a name Meta accepts, also from a title in Tamil', () => {
    expect(metaName('Festival offer!', 'ab12')).toBe('festival_offer_ab12');
    expect(metaName('தீபாவளி', 'ab12')).toBe('message_ab12');
  });

  it('trims the spaces inside a blank, and answers a very long line at once', () => {
    expect(readTemplateText('Hello {{  name  }}, welcome')).toEqual({ body: 'Hello {{1}}, welcome', variables: ['name'] });
    expect(readTemplateText('Hello {{   }}, welcome')).toHaveProperty('problem');
    const started = Date.now();
    readTemplateText(`${'{{'.repeat(2000)}z${'\t'.repeat(20000)}`);
    metaName('_'.repeat(50000), 'abc');
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
