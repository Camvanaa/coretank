import { ColorPalette } from "../../render/colors";
import { TankSpriteCache } from "../../render/geometry";

let sharedSprites: TankSpriteCache | null = null;
let sharedPalette: ColorPalette | null = null;

export function setUiRenderContext(sprites: TankSpriteCache, palette: ColorPalette): void {
    sharedSprites = sprites;
    sharedPalette = palette;
}

export function getUiRenderContext(): { sprites: TankSpriteCache; palette: ColorPalette } {
    if (!sharedSprites) sharedSprites = new TankSpriteCache();
    if (!sharedPalette) sharedPalette = new ColorPalette();
    return { sprites: sharedSprites, palette: sharedPalette };
}
