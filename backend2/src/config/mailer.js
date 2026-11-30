import nodemailer from "nodemailer";
import env from "./env.js";
const transporter=nodemailer.createTransport({
 service:"gmail",auth:{user:env.EMAIL_USER.trim(),pass:env.EMAIL_PASS.replace(/\s/g,"")},
 connectionTimeout:10000,greetingTimeout:10000,socketTimeout:20000
});
export default transporter;
