import {
  Banknote,
  Building2,
  CircuitBoard,
  Headset,
  Landmark,
  Megaphone,
  Users,
  UserRound,
} from "lucide-react";
export const offices = {
  khcn: {
    short: "Cá nhân",
    name: "Khách hàng cá nhân",
    en: "Retail banking",
    icon: UserRound,
    work: ["Rà soát hồ sơ KYC", "Hẹn chăm sóc khách hàng"],
  },
  khdn: {
    short: "Doanh nghiệp",
    name: "Khách hàng doanh nghiệp",
    en: "Corporate banking",
    icon: Building2,
    work: ["Cập nhật hồ sơ doanh nghiệp", "Rà soát cơ hội bán hàng"],
  },
  credit: {
    short: "Tín dụng",
    name: "Hỗ trợ tín dụng & tài sản bảo đảm",
    en: "Credit support",
    icon: Landmark,
    work: ["Rà soát hạn mức", "Đối chiếu tài sản bảo đảm"],
  },
  dvkh: {
    short: "Dịch vụ",
    name: "Dịch vụ khách hàng",
    en: "Customer service",
    icon: Headset,
    work: ["Tiếp nhận yêu cầu dịch vụ", "Theo dõi phản hồi khách hàng"],
  },
  finance: {
    short: "Tài chính",
    name: "Kế toán – Tài chính",
    en: "Finance",
    icon: Banknote,
    work: ["Đối chiếu số liệu cuối ngày", "Chốt báo cáo tháng"],
  },
  hr: {
    short: "Nhân sự",
    name: "Hành chính – Nhân sự",
    en: "Human resources",
    icon: Users,
    work: ["Tiếp nhận nhân sự mới", "Lập kế hoạch đào tạo"],
  },
  mkt: {
    short: "Marketing",
    name: "Truyền thông – Marketing",
    en: "Marketing",
    icon: Megaphone,
    work: ["Chuẩn bị chiến dịch", "Đánh giá hiệu quả tiếp cận"],
  },
  tech: {
    short: "Công nghệ",
    name: "Công nghệ & Ngân hàng số",
    en: "Digital banking",
    icon: CircuitBoard,
    work: ["Tiếp nhận sự cố hệ thống", "Kiểm tra bản sao lưu"],
  },
} as const;
export type Office = keyof typeof offices;
export const officeIds = Object.keys(offices) as Office[];
export function isOffice(id: unknown): id is Office {
  return typeof id === "string" && Object.hasOwnProperty.call(offices, id);
}
