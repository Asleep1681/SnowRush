package com.snowrush.admin;

import com.snowrush.common.ApiException;
import com.snowrush.domain.Announcement;
import com.snowrush.domain.GameRecord;
import com.snowrush.domain.User;
import jakarta.servlet.http.HttpSession;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.*;

/**
 * 管理端：Thymeleaf 页面 + 会话鉴权。
 * 登录后 HttpSession 保存 adminId；未登录访问管理页跳回登录页。
 */
@Controller
@RequestMapping("/admin")
public class AdminController {

    private final AdminService adminService;

    public AdminController(AdminService adminService) {
        this.adminService = adminService;
    }

    @GetMapping("/login")
    public String loginPage() {
        return "admin/login";
    }

    @PostMapping("/login")
    public String login(@RequestParam String username, @RequestParam String password,
                         HttpSession session) {
        adminService.login(username, password)
                .ifPresent(id -> session.setAttribute("adminId", id));
        return "redirect:/admin/users";
    }

    @GetMapping("/logout")
    public String logout(HttpSession session) {
        session.invalidate();
        return "redirect:/admin/login";
    }

    @GetMapping("/users")
    public String users(@RequestParam(required = false) String q, HttpSession session, Model model) {
        Long adminId = requireAdmin(session);
        model.addAttribute("users", adminService.listUsers(q, 200));
        model.addAttribute("q", q == null ? "" : q);
        model.addAttribute("adminId", adminId);
        return "admin/users";
    }

    @GetMapping("/users/{id}")
    public String userDetail(@PathVariable Long id, HttpSession session, Model model) {
        requireAdmin(session);
        User user = adminService.getUser(id)
                .orElseThrow(() -> ApiException.notFound("用户不存在"));
        model.addAttribute("user", user);
        model.addAttribute("userRecords", adminService.listRecords(null, id, 10));
        return "admin/user-detail";
    }

    @PostMapping("/users/{id}/points")
    public String adjustPoints(@PathVariable Long id, @RequestParam int delta,
                               HttpSession session) {
        requireAdmin(session);
        adminService.adjustPoints(id, delta);
        return "redirect:/admin/users/" + id;
    }

    @PostMapping("/users/{id}/ban")
    public String toggleBan(@PathVariable Long id, HttpSession session) {
        requireAdmin(session);
        User user = adminService.getUser(id)
                .orElseThrow(() -> ApiException.notFound("用户不存在"));
        adminService.setBanned(id, !user.isBanned());
        return "redirect:/admin/users/" + id;
    }

    @GetMapping("/records")
    public String records(@RequestParam(required = false) String mode,
                          @RequestParam(required = false) Long userId,
                          HttpSession session, Model model) {
        requireAdmin(session);
        model.addAttribute("records", adminService.listRecords(mode, userId, 200));
        model.addAttribute("mode", mode == null ? "" : mode);
        model.addAttribute("userId", userId == null ? "" : userId);
        return "admin/records";
    }

    @GetMapping("/announcements")
    public String announcements(HttpSession session, Model model) {
        Long adminId = requireAdmin(session);
        model.addAttribute("announcements", adminService.listAnnouncements());
        model.addAttribute("adminId", adminId);
        return "admin/announcements";
    }

    @PostMapping("/announcements")
    public String addAnnouncement(@RequestParam String title, @RequestParam String content,
                                  HttpSession session) {
        Long adminId = requireAdmin(session);
        adminService.addAnnouncement(adminId, title, content);
        return "redirect:/admin/announcements";
    }

    @PostMapping("/announcements/{id}/delete")
    public String deleteAnnouncement(@PathVariable Long id, HttpSession session) {
        requireAdmin(session);
        adminService.deleteAnnouncement(id);
        return "redirect:/admin/announcements";
    }

    private Long requireAdmin(HttpSession session) {
        Long adminId = (Long) session.getAttribute("adminId");
        if (adminId == null) {
            throw ApiException.forbidden("请先登录管理端");
        }
        return adminId;
    }
}
