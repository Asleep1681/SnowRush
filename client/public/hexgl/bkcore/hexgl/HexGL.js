 /*
 * HexGL
 * @author Thibaut 'BKcore' Despoulain <http://bkcore.com>
 * @license This work is licensed under the Creative Commons Attribution-NonCommercial 3.0 Unported License.
 *          To view a copy of this license, visit http://creativecommons.org/licenses/by-nc/3.0/.
 *
 * SnowRush / HexRush integration notes (2026): optional pause and host hooks replace the
 * original static menu/game-over screen. The original game logic and rendering stay intact.
 */

'use strict';
'v1.0.1';

var bkcore = bkcore || {};
bkcore.hexgl = bkcore.hexgl || {};

bkcore.hexgl.HexGL = function(opts)
{
	var self = this;

	this.document = opts.document || document;

	this.a = window.location.href;

	this.active = true;
	this.displayHUD = opts.hud == undefined ? true : opts.hud;
	this.width = opts.width == undefined ? window.innerWidth : opts.width;
	this.height = opts.height == undefined ? window.innerHeight : opts.height;
	
	this.difficulty = opts.difficulty == undefined ? 0 : opts.difficulty;
	this.player = opts.player == undefined ? "Anonym" : opts.player;

	this.track = bkcore.hexgl.tracks[ opts.track == undefined ? 'Cityscape' : opts.track ];

	this.mode = opts.mode == undefined ? 'timeattack' : opts.mode;

	this.controlType = opts.controlType == undefined ? 1 : opts.controlType;
	
	// 0 == low, 1 == mid, 2 == high, 3 == very high
	// the old platform+quality combinations map to these new quality values
	// as follows:
	// mobile + low quality => 0 (LOW)
	// mobile + mid quality OR desktop + low quality => 1 (MID)
	// mobile + high quality => 2 (HIGH)
	// desktop + mid or high quality => 3 (VERY HIGH)
	this.quality = opts.quality == undefined ? 3 : opts.quality;

	if(this.quality === 0)
	{
		this.width /= 2;
		this.height /=2;
	}

	// v5 clarity: the vendored r53 renderer has no setPixelRatio, so render to
	// a supersampled backing buffer and let race.html's canvas CSS downscale it.
	// Only this HexGL runtime is affected; host UI/other scenes stay untouched.
	this.renderPixelRatio = 1.0;
	if(this.quality >= 2)
	{
		var nativeDpr = window.devicePixelRatio || 1;
		// v8.3 clarity: always 2x supersampling on the PC host so the ship
		// silhouette and deck lines stay crisp on large windows.
		this.renderPixelRatio = Math.max(2.0, Math.min(2.5, nativeDpr));
	}
	this.renderWidth = Math.round(this.width * this.renderPixelRatio);
	this.renderHeight = Math.round(this.height * this.renderPixelRatio);

	this.settings = null;
	this.renderer = null;
	this.manager = null;
	this.lib = null;
	this.materials = {};
	this.components = {};
	this.extras = {
		vignetteColor: new THREE.Color(0x458ab1),
		bloom: null,
		fxaa: null
	};

	this.containers = {};
	this.containers.main = opts.container == undefined ? document.body : opts.container;
	this.containers.overlay = opts.overlay == undefined ? document.body : opts.overlay;

	this.gameover = opts.gameover == undefined ? null : opts.gameover;

	this.godmode = opts.godmode == undefined ? false : opts.godmode;
	this.paused = false;
	this._pausedAt = 0;
	this._loopEnabled = false;
	this._rafId = null;
	this.noInput = false;
	this.raceConfig = { maxLaps: 3 };
	this.onRaceFinish = null;

	this.hud = null;

	this.gameplay = null;

	this.composers = {
		game: null
	};

	this.initRenderer();

	function onKeyPress(event)
	{
		if(event.keyCode == 27/*escape*/)
		{
			self.reset();
		}
	}

	this.document.addEventListener('keydown', onKeyPress, false);
}

bkcore.hexgl.HexGL.prototype.start = function()
{

	this.manager.setCurrent("game");
	// SnowRush fix: one persistent render loop. The original loop stopped scheduling as soon as
	// active became false on finish, so reset() set active=true again but nothing ever rendered.
	this._ensureRenderLoop();
	this.initGameplay();
}

bkcore.hexgl.HexGL.prototype._ensureRenderLoop = function()
{
	this._loopEnabled = true;
	if(this._rafId != null) return;
	var self = this;
	function raf()
	{
		self._rafId = null;
		if(!self._loopEnabled) return;
		self.update();
		if(self._loopEnabled) self._rafId = requestAnimationFrame(raf);
	}
	this._rafId = requestAnimationFrame(raf);
}

/** Fully stop rendering when the host leaves for the lobby/logout. reset() can start it again. */
bkcore.hexgl.HexGL.prototype.stopRenderLoop = function()
{
	this._loopEnabled = false;
	if(this._rafId != null)
	{
		cancelAnimationFrame(this._rafId);
		this._rafId = null;
	}
	this.active = false;
	this.paused = false;
	this._pausedAt = 0;
}

bkcore.hexgl.HexGL.prototype.reset = function()
{
	this.active = true;
	this.paused = false;
	this._pausedAt = 0;
	this._ensureRenderLoop();
	this.manager.get('game').objects.lowFPS = 0;
	this.gameplay.start();

	bkcore.Audio.stop('bg');
	bkcore.Audio.stop('wind');
	bkcore.Audio.volume('wind', 0.35);
	bkcore.Audio.play('bg');
	bkcore.Audio.play('wind');
}

bkcore.hexgl.HexGL.prototype.restart = function()
{
	try{ this.document.getElementById('finish').style.display = 'none'; }
	catch(e){};
	this.reset();
}

bkcore.hexgl.HexGL.prototype.update = function()
{
	if(!this.active) return;
	if(this.paused)
	{
		if(!this._pausedAt) this._pausedAt = Date.now();
		if(this.manager.get('game')) this.manager.renderCurrent();
		return;
	}
	if(this._pausedAt)
	{
		// Gameplay's timer is wall-clock based: move its origin by exactly the paused span.
		var pausedFor = Date.now() - this._pausedAt;
		if(this.gameplay && this.gameplay.timer && this.gameplay.timer.time)
			this.gameplay.timer.time.start += pausedFor;
		this._pausedAt = 0;
	}

	if(this.gameplay != null)
		this.gameplay.update();

	this.manager.renderCurrent();
}

bkcore.hexgl.HexGL.prototype.init = function()
{
	// v5 clarity: anisotropic filtering keeps the frost-forged road plates,
	// hull decals and HUD ring sharp at grazing chase-camera angles. Applies
	// only to textures owned by this game's track loader.
	try
	{
		var cap = this.renderer.getMaxAnisotropy ? this.renderer.getMaxAnisotropy() : 1;
		var aniso = this.quality >= 2 ? Math.min(16, cap) : Math.min(2, cap);
		var libData = this.track && this.track.lib ? this.track.lib.data : null;
		if(libData && aniso > 1)
		{
			for(var k in libData.textures)
				if(libData.textures[k] && libData.textures[k].anisotropy !== undefined) libData.textures[k].anisotropy = aniso;
			for(var c in libData.texturesCube)
				if(libData.texturesCube[c] && libData.texturesCube[c].anisotropy !== undefined) libData.texturesCube[c].anisotropy = aniso;
		}
	}
	catch(e) { /* anisotropy is a sharpness bonus, never a boot blocker */ }

	this.initHUD();
	
	this.track.buildMaterials(this.quality);

	this.track.buildScenes(this, this.quality);

	this.initGameComposer();
}

bkcore.hexgl.HexGL.prototype.load = function(opts)
{
	this.track.load(opts, this.quality);
}

bkcore.hexgl.HexGL.prototype.initGameplay = function()
{
	var self = this;

	this.gameplay = new bkcore.hexgl.Gameplay({
		mode: this.mode,
		hud: this.hud,
		shipControls: this.components.shipControls,
		cameraControls: this.components.cameraChase,
		analyser: this.track.analyser,
		pixelRatio: this.track.pixelRatio,
		track: this.track,
		onFinish: function() {
			// SnowRush hook: let the bridge collect the result and release the main loop for a restart.
			self.active = false;
			if(self.components.shipControls != null && self.components.shipControls.mesh != null)
				self.components.shipControls.terminate();
			if(typeof self.onRaceFinish === 'function') self.onRaceFinish(this);
		}
	});
	// Race format is chosen by the host before start; Gameplay.start() keeps this.maxLaps.
	this.gameplay.maxLaps = this.raceConfig.maxLaps || 3;

	this.gameplay.start();

	bkcore.Audio.play('bg');
	bkcore.Audio.play('wind');
	bkcore.Audio.volume('wind', 0.35);
}

bkcore.hexgl.HexGL.prototype.displayScore = function(f, l)
{
	this.active = false;

	var tf = bkcore.Timer.msToTimeString(f);
	var tl = [
		bkcore.Timer.msToTimeString(l[0]),
		bkcore.Timer.msToTimeString(l[1]),
		bkcore.Timer.msToTimeString(l[2])
	];

	if(this.gameover !== null)
	{
		this.gameover.style.display = "block";
		this.gameover.children[0].innerHTML = tf.m + "'" + tf.s + "''" + tf.ms;
		this.containers.main.parentElement.style.display = "none";
		return;
	}

	var t = this.track;
	var dc = this.document.getElementById("finish");
	var ds = this.document.getElementById("finish-state");
	var dh = this.document.getElementById("finish-hallmsg");
	var dr = this.document.getElementById("finish-msg");
	var dt = this.document.getElementById("finish-result");
	var dl1 = this.document.getElementById("finish-lap1");
	var dl2 = this.document.getElementById("finish-lap2");
	var dl3 = this.document.getElementById("finish-lap3");
	var dd = this.document.getElementById("finish-diff")
	var st = this.document.getElementById("finish-twitter");
	var sf = this.document.getElementById("finish-fb");
	var sl = this.document.getElementById("lowfps-msg");
	var d = this.difficulty == 0 ? 'casual' : 'hard';
	var ts = this.hud.timeSeparators;

	if(this.gameplay.result == this.gameplay.results.FINISH)
	{
		ds != undefined && (ds.innerHTML = "Finished!");
		// local record
		if(typeof(Storage)!=="undefined")
		{
			if(localStorage['score-'+t+'-'+d] == undefined || localStorage['score-'+t+'-'+d] > f)
			{
				dr != undefined && (dr.innerHTML = "New local record!");
				localStorage['score-'+t+'-'+d] = f;

				// Export race data
				localStorage['race-'+t+'-replay'] = JSON.Stringify(this.gameplay.raceData.export());
			}
			else
			{
				dr != undefined && (dr.innerHTML = "Well done!");
			}
		}
		// ladder record
		var p = bkcore.hexgl.Ladder.global[t][d][bkcore.hexgl.Ladder.global[t][d].length-2];
		if(p != undefined && p['score'] > f)
		{
			dh != undefined && (dh.innerHTML = "You made it to the HOF!");
		}
		else
		{
			dh != undefined && (dh.innerHTML = "Hall Of Fame");
		}

		dt != undefined && (dt.innerHTML = tf.m + ts[1] + tf.s + ts[2] + tf.ms);
		dl1 != undefined && (dl1.innerHTML = tl[0]["m"] != undefined ? tl[0].m + ts[1] + tl[0].s + ts[2] + tl[0].ms : "-");
		dl2 != undefined && (dl2.innerHTML = tl[1]["m"] != undefined ? tl[1].m + ts[1] + tl[1].s + ts[2] + tl[1].ms : "-");
		dl3 != undefined && (dl3.innerHTML = tl[2]["m"] != undefined ? tl[2].m + ts[1] + tl[2].s + ts[2] + tl[2].ms : "-");

		// Ladder save
		// Undisclosed
	}
	else
	{
		ds != undefined && (ds.innerHTML = "Destroyed!");
		dr != undefined && (dr.innerHTML = "Maybe next time!");
		dh != undefined && (dh.innerHTML = "Hall Of Fame");
		dt != undefined && (dt.innerHTML = "None");
		dl1 != undefined && (dl1.innerHTML = "None");
		dl2 != undefined && (dl2.innerHTML = "None");
		dl3 != undefined && (dl3.innerHTML = "None");
	}

	dd != undefined && (dd.innerHTML = d);
	st != undefined && (st.href='http://twitter.com/share?text='+encodeURIComponent('I just scored '+dt.innerHTML+' in '+'Cityscape ('+d+') on #HexGL! Come try it and beat my record on '));
	sf != undefined && (sf.href='http://www.facebook.com/sharer.php?s=100'
		+'&p[title]='+encodeURIComponent('I just scored '+dt.innerHTML+' in '+'Cityscape ('+d+') on HexGL!')
		+'&p[summary]='+encodeURIComponent('HexGL is a futuristic racing game built by Thibaut Despoulain (BKcore) using HTML5, Javascript and WebGL. Come challenge your friends on this fast-paced 3D game!')
		+'&p[url]='+encodeURIComponent('http://hexgl.bkcore.com')
		+'&p[images][0]='+encodeURIComponent('http://hexgl.bkcore.com/image.png'));

	bkcore.hexgl.Ladder.displayLadder('finish-ladder', t, d, 8);

	if(this.manager.get('game').objects.lowFPS >= 999)
		sl != undefined && (sl.innerHTML = 'Note: Your framerate was pretty low, you should try a lesser graphic setting!');
	else
		sl != undefined && (sl.innerHTML = '');

	dc.style.display = 'block';
}

bkcore.hexgl.HexGL.prototype.initRenderer = function()
{
	var renderer = new THREE.WebGLRenderer({
		// High quality gets true multisampling in addition to supersampling.
		antialias: this.quality >= 2,
		clearColor: 0x000000
	});

	// desktop + quality mid or high
	if(this.quality > 2)
	{
		renderer.physicallyBasedShading = true;
		renderer.gammaInput = true;
		renderer.gammaOutput = true;
		renderer.shadowMapEnabled = true;
		renderer.shadowMapSoft = true;
	}

	renderer.autoClear = false;
	renderer.sortObjects = false;
	renderer.setSize( this.renderWidth, this.renderHeight );
	renderer.domElement.style.position = "relative";

	this.containers.main.appendChild( renderer.domElement );
	this.canvas = renderer.domElement;
	this.renderer = renderer;
	this.manager = new bkcore.threejs.RenderManager(renderer);
}

bkcore.hexgl.HexGL.prototype.initHUD = function()
{
	if(!this.displayHUD) return;
	this.hud = new bkcore.hexgl.HUD({
		width: this.width,
		height: this.height,
		pixelRatio: this.renderPixelRatio,
		font: "BebasNeueRegular",
		bg: this.track.lib.get("images", "hud.bg"),
		speed: this.track.lib.get("images", "hud.speed"),
		shield: this.track.lib.get("images", "hud.shield")
	});
	this.containers.overlay.appendChild(this.hud.canvas);
}

bkcore.hexgl.HexGL.prototype.initGameComposer = function()
{
	var renderTargetParameters = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBFormat, stencilBuffer: false };
	// Composer buffers must match the supersampled drawing buffer, otherwise
	// the final linear "screen" pass would quietly undo the HiDPI gain.
	var renderTarget = new THREE.WebGLRenderTarget( this.renderWidth, this.renderHeight, renderTargetParameters );

	// GAME COMPOSER
	var renderSky = new THREE.RenderPass( this.manager.get("sky").scene, this.manager.get("sky").camera );

	var renderModel = new THREE.RenderPass( this.manager.get("game").scene, this.manager.get("game").camera );
	renderModel.clear = false;

	this.composers.game = new THREE.EffectComposer( this.renderer, renderTarget );

	var effectScreen = new THREE.ShaderPass( THREE.ShaderExtras[ "screen" ] );
	effectScreen.renderToScreen = true;
	var effectVignette = new THREE.ShaderPass( THREE.ShaderExtras[ "vignette" ] );

	var effectHex = new THREE.ShaderPass( bkcore.threejs.Shaders[ "hexvignette" ] );
	effectHex.uniforms[ 'size' ].value = 512.0 * (this.renderWidth/1633);
	effectHex.uniforms[ 'rx' ].value = this.renderWidth;
	effectHex.uniforms[ 'ry' ].value = this.renderHeight;
	effectHex.uniforms[ 'tHex' ].texture = this.track.lib.get("textures", "hex");
	effectHex.uniforms[ 'color' ].value = this.extras.vignetteColor;

	effectHex.renderToScreen = true;

	this.composers.game.addPass( renderSky );
	this.composers.game.addPass( renderModel );

	// if(this.quality > 0 && !this.mobile)
	// {
	// 	var effectFXAA = new THREE.ShaderPass( THREE.ShaderExtras[ "fxaa" ] );
	// 	effectFXAA.uniforms[ 'resolution' ].value.set( 1 / this.width, 1 / this.height );

	// 	this.composers.game.addPass( effectFXAA );

	// 	this.extras.fxaa = effectFXAA;
	
	// }
	
	// desktop + quality mid or high
	if(this.quality > 2)
	{
		var effectBloom = new THREE.BloomPass( 0.8, 25, 4 , 256);

		this.composers.game.addPass( effectBloom );

		this.extras.bloom = effectBloom;
	}

	// desktop + quality low, mid or high
	// OR
	// mobile + quality mid or high
	if(this.quality > 0)
		this.composers.game.addPass( effectHex );
	else
		this.composers.game.addPass( effectScreen );
}

bkcore.hexgl.HexGL.prototype.createMesh = function(parent, geometry, x, y, z, mat)
{
	geometry.computeTangents();

	var mesh = new THREE.Mesh( geometry, mat );
	mesh.position.set( x, y, z );
	parent.add(mesh);

	// desktop + quality mid or high
	if(this.quality > 2)
	{
		mesh.castShadow = true;
		mesh.receiveShadow = true;
	}

	return mesh;
}

bkcore.hexgl.HexGL.prototype.tweakShipControls = function()
{
	var c = this.components.shipControls;
	// v6/v7.2 speed model: both classes drive normally at up to 600 km/h
	// (hardSpeedCap 6.0). A nitro strip adds +100 for 3 s and a charged drift
	// release adds +100 over the current speed for 2 s (no fixed 700 reset);
	// overSpeedCap 7.0 enforces the absolute 700 ceiling.
	c.hardSpeedCap = 6.0;
	c.overSpeedCap = 7.0;
	if(this.difficulty == 1)
	{
		c.airResist = 0.035;
		c.airDrift = 0.07;
		c.thrust = 0.033;
		c.airBrake = 0.04;
		c.maxSpeed = 6.0;
		c.boosterSpeed = 1.0;
		c.boosterDecay = 0.0125;
		c.angularSpeed = 0.0135;
		c.airAngularSpeed = 0.0155;
		c.rollAngle = 0.6;
		c.shieldDamage = 0.03;
		c.collisionSpeedDecrease = 0.8;
		c.collisionSpeedDecreaseCoef = 0.5;
		c.rollLerp = 0.1;
		c.driftLerp = 0.4;
		c.angularLerp = 0.4;
		c.driftYawBoost = 0.65;
		c.driftSlide = 1.0;
		c.driftSideVelocity = 1.7;
		c.driftDrag = 0.5;
		c.driftBoostRatio = 0.42;
	}
	else if(this.difficulty == 0)
	{
		c.airResist = 0.02;
		c.airDrift = 0.06;
		c.thrust = 0.023;
		c.airBrake = 0.025;
		c.maxSpeed = 6.0;
		c.boosterSpeed = 1.0;
		c.boosterDecay = 0.0125;
		c.angularSpeed = 0.0125;
		c.airAngularSpeed = 0.0135;
		c.rollAngle = 0.6;
		c.shieldDamage = 0.06;
		c.collisionSpeedDecrease = 0.8;
		c.collisionSpeedDecreaseCoef = 0.5;
		c.rollLerp = 0.07;
		c.driftLerp = 0.3;
		c.angularLerp = 0.4;
		c.driftYawBoost = 0.55;
		c.driftSlide = 0.95;
		c.driftSideVelocity = 1.55;
		c.driftDrag = 0.45;
		c.driftBoostRatio = 0.42;
	}

	if(this.godmode)
		c.shieldDamage = 0.0;
}
