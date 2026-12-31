/**
 * What a tool says when it cannot do what it was asked: a detail missing, a value it cannot take. Written for the person, so
 * it reaches the model word for word (`toolErrorForModel`) and the model can ask for exactly that. Any other error stays
 * hidden: its words may name tables, ids or files.
 */
export class ToolRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolRefusal';
  }
}
