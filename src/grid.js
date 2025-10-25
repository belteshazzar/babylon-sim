
export class Grid {

  constructor(cols, rows, tileSize, cellType) {
    this.cols = cols;
    this.rows = rows;
    this.tileSize = tileSize;

    this.cells = new Array(cols * rows).fill(0).map(() => ({
      t: cellType,
      data: {}
    }));

  }

  inBounds(x,y) {
    return x >= 0 && y >= 0 && x < this.cols && y < this.rows;
  }

  distance(x1, y1, x2, y2) {
    return Math.abs(x1-x2)+Math.abs(y1-y2);
  }

  neighbors(x, y) {
    return [[1,0],[-1,0],[0,1],[0,-1]].map( ([dx,dy]) => ({x: x+dx, y: y+dy})).filter(p => this.inBounds(p.x,p.y));
  }

  getCell(x, y) {
    if (x < 0 || x >= this.cols || y < 0 || y >= this.rows) {
      throw new Error('Invalid cell coordinates');
    }
    return this.cells[y * this.cols + x];
  }

}