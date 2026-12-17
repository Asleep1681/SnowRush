package com.snowrush.web;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/**
 * 静态入口：PC 游戏页与手机手柄页。
 * B/C 的构建产物直接放入 resources/static/game/ 与 resources/static/controller/ 即可。
 */
@Controller
public class StaticPageController {

    /** PC 游戏页（Three.js 页面） */
    @GetMapping("/")
    public String game() {
        return "redirect:/game/index.html";
    }

    /** 手机手柄页 */
    @GetMapping("/controller")
    public String controller() {
        return "redirect:/controller/index.html";
    }
}
