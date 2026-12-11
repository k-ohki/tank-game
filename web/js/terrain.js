export const TERRAIN = {
  mars:{floor:'#aa6655',wall:'#713c43',cover:'#dd967b'},
  neptune:{floor:'#365973',wall:'#6688a4',cover:'#94d6cd'},
  mercury:{floor:'#847982',wall:'#535361',cover:'#c3a890'},
  wood: { floor: '#ead3a3', wall: '#c39558', cover: '#ddb77b' },
  tatami: { floor: '#b4aa65', wall: '#624936', cover: '#e0c28a' },
  snow: { floor: '#dbeef2', wall: '#90b5c9', cover: '#bfdce7' },
  brick: { floor: '#bc8a70', wall: '#8c4537', cover: '#bf7954' },
  cave: { floor: '#777582', wall: '#53505f', cover: '#a19382' },
};

export const TANK_SKINS = {
  standard: { width: 1, height: 1, plating: '#b07b48', accent: '#f7d4a0' },
  runner: { width: 0.79, height: 0.78, accent: '#c6ec8f', plating: '#607846' },
  guard: { width: 1.06, height: 0.94, accent: '#f7c6a1', plating: '#977660' },
  vanguard: { width: 1.10, height: 1.03, accent: '#b8edea', plating: '#374f58' },
  scout: { width: 0.76, height: 0.82, accent: '#c2fce2', plating: '#788d9a' },
  heavy: { width: 1.14, height: 1.16, accent: '#ffe0a0', plating: '#525f52' },
};

export function paintTerrain(g, width, height, theme) {
  const palette = TERRAIN[theme];
  g.fillStyle = palette.floor;
  g.fillRect(0, 0, width, height);
  const unit = width / 24;
  if(['mars','neptune','mercury'].includes(theme)){
    for(let i=0;i<48;i++){
      const x=(i*337%997)/997*width, y=(i*179%991)/991*height;
      const r=unit*(0.12+(i%6)*0.08);
      g.beginPath(); g.ellipse(x,y,r,r*0.73,0,0,Math.PI*2);
      g.fillStyle='#1513283b'; g.fill(); g.strokeStyle='#e4dbfa4d'; g.stroke();
    }
  } else if (theme === 'tatami') {
    // 四畳ずつ敷き目を回し、縁の菱織りとい草の向きが盤面にも見えるようにする。
    const side = unit * 4, half = side / 2;
    for (let row = 0; row * side < height; row++) for (let col = 0; col * side < width; col++) {
      g.save();
      g.translate(col * side + side / 2, row * side + side / 2);
      if ((col + row) % 2) g.rotate(Math.PI / 2);
      g.translate(-side / 2, -side / 2);
      for (let mat = 0; mat < 2; mat++) {
        const y = mat * half;
        g.fillStyle = ['#a49860', '#afa46b', '#b6a96d', '#b4aa75'][(col + row * 2 + mat) % 4];
        g.fillRect(0, y, side, half);
        g.fillStyle = '#53533433';
        for (let x = 0; x < side; x += 2.6) g.fillRect(x, y, 0.85, half);
        g.fillStyle = '#344f42'; g.fillRect(0, y, side, 3.8);
        g.fillStyle = '#b8a166';
        for (let x = 1; x < side; x += 7) {
          g.beginPath(); g.moveTo(x, y + 1.9); g.lineTo(x + 2.3, y + 0.45);
          g.lineTo(x + 4.6, y + 1.9); g.lineTo(x + 2.3, y + 3.3); g.fill();
        }
        g.fillStyle = '#675a3d'; g.fillRect(0, y, 1.1, half);
      }
      g.restore();
    }
  } else if (theme === 'brick') {
    // Individual pavers pick up different amounts of ochre and soot.
    const tileH = unit / 2;
    const kiln = ['#b27f68','#be8c70','#ad7964','#bb886d','#b4826b'];
    for(let r=0;r*tileH<height;r++) for(let c=-1;c*unit<width;c++){
      const x=(c+(r%2)*0.5)*unit, y=r*tileH;
      g.fillStyle=kiln[Math.abs(c*17+r*13+c*r)%kiln.length];
      g.fillRect(x,y,unit,tileH);
      g.fillStyle='#f9dfb72d'; g.fillRect(x+2,y+2,unit-3,1);
      g.fillStyle='#633d3426'; g.fillRect(x+2,y+tileH-2,unit-2,2);
    }
    const row = unit / 2;
    g.fillStyle = '#efd7b566';
    for (let y = 0; y < height; y += row) {
      g.fillRect(0, y, width, row * 0.09);
      for (let x = (Math.round(y / row) % 2) * row; x < width; x += unit) g.fillRect(x, y, row * 0.09, row);
    }
  } else {
    for (let i = 0; i < 300; i++) {
      const x = ((i * 389) % 997) / 997 * width;
      const y = ((i * 227) % 991) / 991 * height;
      g.fillStyle = theme === 'snow' ? (i % 2 ? '#ffffff70' : '#87b6cd48') : (i % 2 ? '#29253838' : '#b7adc040');
      g.beginPath();
      g.ellipse(x, y, unit * (0.09 + (i % 9) / 18), unit * 0.10, i % 7, 0, Math.PI * 2);
      g.fill();
    }
  }
}

export const ENEMY_SKINS = {
  guard:{main:'#8c587c',dark:'#432639',width:1.08,height:1.08,marks:4},
  sentinel:{main:'#4284f3',dark:'#213968',width:1,height:.9,marks:4},
  oracle:{main:'#a26aff',dark:'#392653',width:1.06,height:.96,marks:5},
  photon:{main:'#35cace',dark:'#302452',width:0.92,height:0.81,marks:3},
  easy: { main: '#74a35c', dark: '#344b37', width: 0.88, height: 0.87, marks: 1 },
  normal: { main: '#d28a3c', dark: '#60452e', width: 1, height: 1, marks: 2 },
  boss: { main: '#684b89', dark: '#271b36', width: 1.28, height: 1.31, marks: 4 },
  hard: { main: '#ac4148', dark: '#452f41', width: 1.13, height: 1.12, marks: 3 },
};

// 同じ壁材を3Dの面と2Dの上面で共有する。128を基準に目地や金具を描く。
export function paintBlock(g, w, h, theme, cover = false) {
  const palette = TERRAIN[theme];
  g.save();
  g.scale(w / 128, h / 128);
  g.fillStyle = cover ? palette.cover : palette.wall;
  g.fillRect(0, 0, 128, 128);
  if (cover || theme === 'tatami') {
    g.strokeStyle = '#392d2359';
    for (let i = 0; i < 128; i += 16) {
      g.beginPath(); g.moveTo(0, i); g.bezierCurveTo(29, i + 5, 79, i - 3, 128, i + 1); g.stroke();
    }
    g.fillStyle = cover ? '#584937' : '#432e24';
    for (const x of [12, 110]) {
      g.fillRect(x, 0, 6, 128);
      g.fillStyle = '#cfb998';
      for (const y of [9, 109]) g.fillRect(x + 1, y, 3, 3);
      g.fillStyle = '#584937';
    }
  } else if (theme === 'brick') {
    for (let r = 0; r < 4; r++) {
      for (let c = -1; c < 2; c++) {
        const x = c * 64 + r % 2 * 32, y = r * 32;
        g.fillStyle = (r + c) % 2 ? '#a2614b' : '#874c3c'; g.fillRect(x, y, 64, 32);
        g.fillStyle = '#d2b59a'; g.fillRect(x, y, 64, 3); g.fillRect(x, y, 3, 32);
        g.fillStyle = '#502d2544'; g.fillRect(x + 3, y + 26, 61, 6);
      }
    }
  } else {
    const ice = theme === 'snow';
    const shades = ice ? ['#e2f1f1','#c0dce6','#a3c5d4','#8eacbf'] : ['#777981','#616572','#565a65','#434854'];
    for (let row = 0; row < 4; row++) for (let col = -1; col < 4; col++) {
      const x = col * 43 + (row % 2) * 18, y = row * 33;
      g.fillStyle = shades[Math.abs(col * 7 + row * 3) % 4];
      g.beginPath(); g.moveTo(x, y + 7); g.lineTo(x + 12, y); g.lineTo(x + 41, y + 2);
      g.lineTo(x + 45, y + 25); g.lineTo(x + 31, y + 34); g.lineTo(x + 1, y + 30); g.closePath(); g.fill();
      g.strokeStyle = ice ? '#f8ffffff' : '#a4a4aa77'; g.stroke();
    }
  }
  const edge=g.createLinearGradient(0,0,128,128);
  edge.addColorStop(0,'#fff8dc40'); edge.addColorStop(0.35,'#fff8dc00'); edge.addColorStop(1,'#201c292e');
  g.fillStyle=edge; g.fillRect(0,0,128,128);
  g.fillStyle='#fff8db54'; g.fillRect(0,0,128,2); g.fillRect(0,0,2,128);
  g.fillStyle='#201a2548'; g.fillRect(0,126,128,2);
  g.restore();
}

export function weatherFloor(g, w, h, theme) {
  g.save();
  let seed = 7259;
  const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < 3500; i++) {
    const x = rand() * w, y = rand() * h;
    g.fillStyle = i % 2 ? '#211e1a13' : '#ffffff26';
    g.fillRect(x, y, w * (0.001 + rand() * 0.002), 1);
  }
  // Broad pools of light are baked once so details stay stable as the camera moves.
  for(let i=0;i<15;i++){
    const x=rand()*w, y=rand()*h, radius=w*(0.06+rand()*0.16);
    const light=g.createRadialGradient(x,y,0,x,y,radius);
    const hues=theme==='cave'?['rgba(126,171,175,0.24)','rgba(54,41,64,0.23)']:
      theme==='snow'?['rgba(255,255,255,0.49)','rgba(120,155,192,0.22)']:
      ['rgba(255,225,157,0.22)','rgba(94,62,46,0.15)'];
    light.addColorStop(0,hues[i%2]); light.addColorStop(1,'rgba(128,128,128,0)');
    g.fillStyle=light; g.fillRect(x-radius,y-radius,radius*2,radius*2);
  }
  if(theme==='cave'){
    for(let i=0;i<68;i++){
      let x=rand()*w,y=rand()*h;
      g.strokeStyle='#37384755'; g.lineWidth=1; g.beginPath(); g.moveTo(x,y);
      for(let n=0;n<4;n++){x+=3+rand()*10; y+=(rand()-.55)*11; g.lineTo(x,y);}
      g.stroke();
    }
  }
  if (theme === 'tatami') {
    // 外周の縁側。室内の畳と異なる板目、継ぎ目、真鍮の鋲を描く。
    for (const y of [h / 16, h * 14 / 16]) {
      const plank = h / 16;
      for (let n = 0; n < 4; n++) {
        g.fillStyle = ['#8f6042', '#936749', '#815a3e', '#9c6c48'][n];
        g.fillRect(0, y + n * plank / 4, w, plank / 4);
        g.fillStyle = '#4a382c'; g.fillRect(0, y + n * plank / 4, w, 0.9);
        for (let x = (n % 3) * 56; x < w; x += 168) {
          g.fillRect(x, y + n * plank / 4, 1.2, plank / 4);
          g.fillStyle = '#bf9869'; g.fillRect(x + 3, y + n * plank / 4 + 3, 1.6, 1.6); g.fillStyle = '#4a382c';
        }
      }
    }
  } else if (theme === 'snow') {
    // 風下に積もった雪の稜線。地面のコントラストを抑えて弾を読みやすく保つ。
    for (let i = 0; i < 62; i++) {
      const x = rand() * w, y = rand() * h, length = 18 + rand() * 72;
      g.fillStyle = '#8aa9bf32';
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + length / 2, y - 12, x + length, y - 5);
      g.quadraticCurveTo(x + length / 2, y - 7, x, y); g.fill();
      g.strokeStyle = '#ffffffa8'; g.beginPath(); g.moveTo(x, y - 1);
      g.quadraticCurveTo(x + length / 2, y - 13, x + length, y - 6); g.stroke();
    }
  }
  if (theme === 'cave' || theme === 'brick') {
    // 埋設軌道。まくら木、連結金具、錆の縁を床面に焼き込む。
    g.translate(w * 0.1, h * 0.70); g.rotate(theme === 'cave' ? -0.29 : -0.08);
    const gap = w / 36;
    g.fillStyle = '#49372dc9';
    for (let x = -w / 5; x < w; x += w / 45) g.fillRect(x, -gap * 0.74, w / 140, gap * 1.5);
    for (const y of [-gap / 2, gap / 2]) {
      g.fillStyle = '#493e39'; g.fillRect(-w / 5, y, w * 1.3, 4);
      g.fillStyle = '#c0b4a0'; g.fillRect(-w / 5, y, w * 1.3, 1.3);
    }
  }
  g.restore();
}
