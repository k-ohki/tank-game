// 選択画面のジオラマ。WebGLコンテキストは1つを再利用し、カードには静止画を貼る。
import { MAPS, COURSES, ALL_STAGES } from '../shared/maps.js';
import { COLS, ROWS, PLAYER_COLORS } from '../shared/constants.js';
import { TERRAIN, paintTerrain, weatherFloor } from './terrain.js';

const THREE = window.THREE;

export class CoursePreview {
  constructor() {
    this.images = new Map();
    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
      this.renderer.setSize(320, 184);
      this.renderer.setClearColor(0x292b28);
      this.renderer.shadowMap.enabled=true;
      this.renderer.shadowMap.type=THREE.PCFSoftShadowMap;
      this.camera = new THREE.OrthographicCamera(-19, 19, 11, -11, 0.1, 110);
      this.camera.position.set(-15, 29, 28);
      this.camera.lookAt(0, 0, 0);
      this.block = new THREE.BoxGeometry(1, 1, 1);
      this.transform = new THREE.Object3D();
    } catch { this.renderer = null; }
  }

  card(index, story = false) {
    const key = story ? 'mission-' + index : index;
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 184;
    canvas.setAttribute('aria-hidden', 'true');
    const context = canvas.getContext('2d');
    if (!this.images.has(key)) {
      const stage = story ? ALL_STAGES[index] : null;
      const course = stage?.course ?? index;
      const rows = MAPS[course];
      const palette = TERRAIN[COURSES[course].theme];
      if (this.renderer) {
        const scene = new THREE.Scene();
        scene.add(new THREE.HemisphereLight(0xfff7ed, 0x745948, 1.12));
        const light = new THREE.DirectionalLight(0xffe9ca, 0.94);
        light.position.set(-5, 8, -4);
        light.castShadow=true;
        Object.assign(light.shadow.camera,{left:-18,right:18,top:18,bottom:-18,near:0.1,far:65});
        light.position.multiplyScalar(3);
        light.shadow.bias=-0.001; light.shadow.normalBias=0.035;
        scene.add(light);
        const theme=COURSES[course].theme;
        const surface=document.createElement('canvas');
        surface.width=576; surface.height=384;
        const brush=surface.getContext('2d');
        brush.scale(0.6,0.6);
        if(theme==='wood'){
          brush.fillStyle=palette.floor; brush.fillRect(0,0,960,640);
          brush.fillStyle='#95683e66'; for(let y=0;y<640;y+=32) brush.fillRect(0,y,960,1.4);
        } else paintTerrain(brush,960,640,theme);
        weatherFloor(brush,960,640,theme);
        const surfaceMap=new THREE.CanvasTexture(surface);
        const plate=new THREE.Mesh(new THREE.PlaneGeometry(COLS,ROWS),new THREE.MeshLambertMaterial({map:surfaceMap}));
        plate.rotation.x=-Math.PI/2; plate.position.y=-0.058; plate.receiveShadow=true; scene.add(plate);
        const colors = { floor: palette.floor, '#': palette.wall, o: palette.cover, mount: '#49555a' };
        const boxes = { floor: [[0, -0.52, 0, COLS+.22, 0.9, ROWS+.22]], '#': [], o: [], mount: [] };
        rows.forEach((row, y) => [...row].forEach((tile, x) => {
          if (tile === '#' || tile === 'o') boxes[tile].push([x - (COLS-1)/2, tile === '#' ? 0.5 : 0.33, y - (ROWS-1)/2, 0.97, tile === '#' ? 1.16 : 0.82, 0.97]);
          else if (/[1-4]/.test(tile)) {
            colors[tile] = PLAYER_COLORS[Number(tile) - 1].main;
            boxes[tile] = [[x - (COLS-1)/2, 0.15, y - (ROWS-1)/2, 0.55, 0.37, 0.56]];
          }
        }));
        for (const [x, y, dir] of stage?.towers ?? []) {
          const angle = dir * Math.PI / 2;
          boxes.mount.push([x - (COLS-1)/2 + Math.cos(angle) * 0.8, 0.42, y - (ROWS-1)/2 + Math.sin(angle) * 0.8, 0.66, 0.84, 0.65]);
        }
        for (const [kind, tiles] of Object.entries(boxes)) {
          if (!tiles.length) continue;
          const mesh = new THREE.InstancedMesh(this.block, new THREE.MeshLambertMaterial({ color: colors[kind] }), tiles.length);
          tiles.forEach(([x, y, z, w, h, d], i) => {
            this.transform.position.set(x, y, z);
            this.transform.scale.set(w, h, d);
            this.transform.updateMatrix();
            mesh.setMatrixAt(i, this.transform.matrix);
          });
          mesh.castShadow=kind!=='floor'; mesh.receiveShadow=true;
          scene.add(mesh);
        }
        this.renderer.render(scene, this.camera);
        context.drawImage(this.renderer.domElement, 0, 0);
        surfaceMap.dispose(); plate.geometry.dispose(); light.shadow.dispose?.();
        for (const child of scene.children) { child.dispose?.(); child.material?.dispose(); }
      } else {
        context.fillStyle = '#272523';
        context.fillRect(0, 0, 320, 184);
        for (let y = 0; y < rows.length; y++) for (let x = 0; x < rows[y].length; x++) {
          const tile = rows[y][x], sx = 70 + x * 9 - y * 3.2, sy = 25 + y * 7 + x * 1.7;
          const h = tile === '#' ? 8 : tile === 'o' ? 4 : 0;
          context.fillStyle = '#302820'; context.fillRect(sx, sy - h, 9, 8 + h);
          context.fillStyle = tile === '#' ? palette.wall : tile === 'o' ? palette.cover : palette.floor;
          context.fillRect(sx, sy - h, 8.5, 7);
        }
      }
      this.images.set(key, canvas);
      return canvas;
    }
    context.drawImage(this.images.get(key), 0, 0);
    return canvas;
  }
}
