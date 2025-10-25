
export class Agents {
  constructor(grid) {
    this.grid = grid;
    this.agents = [];
    this.nextAgentId = 1;
  }

  count() {
    return this.agents.length;
  }

  add(role,x,y) {
    this.agents.push({
      id: this.nextAgentId++,
      role,
      x,
      y,
      job: null,
      path: [],
      carrying: {
        type: null,
        qty: 0
      },
      history: []
    }); 
  }

  countWorkersAt(x, y, roles=null){
    let c=0;

    for (const a of this.agents) {
      const matchesRole = !roles || roles.includes(a.role);
      const onThisJob = a.job && a.job.pos && a.job.pos.x === x && a.job.pos.y === y;
      if (matchesRole && onThisJob) c++;
    }

    return c;
  }

  each(callback) {
    for (const agent of this.agents) {
      callback(agent);
    }
  }

  map(callback) {
    return this.agents.map(callback);
  }

  find(predicate) {
    return this.agents.find(predicate);
  }
}