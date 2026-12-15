import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, ChevronRight, ChevronLeft, UserPlus, Trash2, CheckCircle, Users, User, ClipboardList, AlertCircle } from 'lucide-react';

export default function RegistrationModal({ isOpen, onClose }) {
  const [step, setStep] = useState(1);
  const [errors, setErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formData, setFormData] = useState({
    teamName: '',
    track: '',
    captain: { name: '', school: '', telegram: '', phone: '' },
    members: [{ name: '', telegram: '' }, { name: '', telegram: '' }]
  });

  // Reset on close
  useEffect(() => {
    if (!isOpen) {
      setTimeout(() => {
        setStep(1);
        setErrors({});
        setFormData({
          teamName: '',
          track: '',
          captain: { name: '', school: '', telegram: '', phone: '' },
          members: [{ name: '', telegram: '' }, { name: '', telegram: '' }]
        });
      }, 300);
    }
  }, [isOpen]);

  // Prevent body scroll when modal is open
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => { document.body.style.overflow = ''; };
  }, [isOpen]);

  const tracks = [
    'EdTech & AI',
    'Smart City & Urban',
    'Open Innovation'
  ];

  const validateStep1 = () => {
    const newErrors = {};
    if (!formData.teamName || formData.teamName.length < 2) {
      newErrors.teamName = 'Название команды должно содержать минимум 2 символа';
    }
    if (!formData.track) {
      newErrors.track = 'Выберите трек';
    }
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const validateStep2 = () => {
    const newErrors = {};
    if (!formData.captain.name) newErrors['captain.name'] = 'Введите ФИО капитана';
    if (!formData.captain.school) newErrors['captain.school'] = 'Введите школу и класс';
    if (!formData.captain.telegram || !formData.captain.telegram.startsWith('@')) {
      newErrors['captain.telegram'] = 'Telegram должен начинаться с @';
    }
    if (!formData.captain.phone || formData.captain.phone.length < 10) {
      newErrors['captain.phone'] = 'Введите корректный номер телефона';
    }
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const validateStep3 = () => {
    const newErrors = {};
    if (formData.members.length < 2) {
      newErrors.membersCount = 'В команде должно быть минимум 2 участника помимо капитана';
    }
    formData.members.forEach((m, index) => {
      if (!m.name) newErrors[`member.${index}.name`] = 'Введите ФИО участника';
      if (!m.telegram || !m.telegram.startsWith('@')) {
        newErrors[`member.${index}.telegram`] = 'Telegram должен начинаться с @';
      }
    });
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleNext = () => {
    if (step === 1 && validateStep1()) setStep(2);
    else if (step === 2 && validateStep2()) setStep(3);
  };

  const handlePrev = () => {
    if (step > 1) setStep(step - 1);
  };

  const handleSubmit = async () => {
    if (validateStep3()) {
      setIsSubmitting(true);
      // Simulate API call
      await new Promise(resolve => setTimeout(resolve, 1500));
      setIsSubmitting(false);
      setStep(4);
    }
  };

  const addMember = () => {
    if (formData.members.length < 4) {
      setFormData({
        ...formData,
        members: [...formData.members, { name: '', telegram: '' }]
      });
    }
  };

  const removeMember = (index) => {
    if (formData.members.length > 2) {
      const newMembers = formData.members.filter((_, i) => i !== index);
      setFormData({ ...formData, members: newMembers });
    }
  };

  const updateCaptain = (field, value) => {
    setFormData({
      ...formData,
      captain: { ...formData.captain, [field]: value }
    });
    if (errors[`captain.${field}`]) {
      setErrors({ ...errors, [`captain.${field}`]: null });
    }
  };

  const updateMember = (index, field, value) => {
    const newMembers = [...formData.members];
    newMembers[index][field] = value;
    setFormData({ ...formData, members: newMembers });
    if (errors[`member.${index}.${field}`]) {
      setErrors({ ...errors, [`member.${index}.${field}`]: null });
    }
  };

  const _variants = {
    enter: (direction) => {
      return {
        x: direction > 0 ? 50 : -50,
        opacity: 0
      };
    },
    center: {
      zIndex: 1,
      x: 0,
      opacity: 1
    },
    exit: (direction) => {
      return {
        zIndex: 0,
        x: direction < 0 ? 50 : -50,
        opacity: 0
      };
    }
  };

  const inputClass = (error) => `w-full bg-white/5 border ${error ? 'border-red-500' : 'border-white/10'} rounded-xl px-4 py-3 text-white placeholder-white/40 focus:outline-none focus:ring-2 focus:ring-purple-500/50 transition-all`;

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
        onClick={(e) => {
          if (e.target === e.currentTarget && step !== 4) onClose();
        }}
      >
        <motion.div
          initial={{ scale: 0.95, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.95, opacity: 0 }}
          className="relative w-full max-w-lg bg-[#15151A] rounded-2xl shadow-2xl border border-white/10 overflow-hidden flex flex-col max-h-[90vh]"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between p-6 border-b border-white/10">
            <h2 className="text-2xl font-bold text-white flex items-center gap-2">
              {step === 1 && <ClipboardList className="text-purple-500" />}
              {step === 2 && <User className="text-purple-500" />}
              {step === 3 && <Users className="text-purple-500" />}
              {step === 4 && <CheckCircle className="text-green-500" />}
              Регистрация
            </h2>
            {step !== 4 && (
              <button
                onClick={onClose}
                className="p-2 text-white/50 hover:text-white hover:bg-white/10 rounded-full transition-colors"
              >
                <X size={20} />
              </button>
            )}
          </div>

          {/* Progress Indicator */}
          {step !== 4 && (
            <div className="px-6 pt-6">
              <div className="flex gap-2">
                {[1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className={`h-1.5 rounded-full flex-1 transition-all duration-300 ${
                      i < step ? 'bg-purple-500' : i === step ? 'bg-blue-500' : 'bg-white/10'
                    }`}
                  />
                ))}
              </div>
              <div className="flex justify-between mt-2 text-xs text-white/50 font-medium">
                <span className={step >= 1 ? 'text-white/80' : ''}>Команда</span>
                <span className={step >= 2 ? 'text-white/80' : ''}>Капитан</span>
                <span className={step >= 3 ? 'text-white/80' : ''}>Участники</span>
              </div>
            </div>
          )}

          {/* Form Content */}
          <div className="p-6 overflow-y-auto flex-1 custom-scrollbar">
            <AnimatePresence mode="wait">
              {step === 1 && (
                <motion.div
                  key="step1"
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 20 }}
                  className="space-y-5"
                >
                  <div>
                    <label className="block text-sm font-medium text-white/70 mb-1.5">Название команды</label>
                    <input
                      type="text"
                      value={formData.teamName}
                      onChange={(e) => {
                        setFormData({ ...formData, teamName: e.target.value });
                        if (errors.teamName) setErrors({ ...errors, teamName: null });
                      }}
                      className={inputClass(errors.teamName)}
                      placeholder="Введите название"
                    />
                    {errors.teamName && <p className="mt-1.5 text-xs text-red-500 flex items-center gap-1"><AlertCircle size={12}/>{errors.teamName}</p>}
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-white/70 mb-1.5">Трек хакатона</label>
                    <div className="space-y-2">
                      {tracks.map((track) => (
                        <label
                          key={track}
                          className={`flex items-center p-4 rounded-xl border cursor-pointer transition-all ${
                            formData.track === track
                              ? 'border-purple-500 bg-purple-500/10'
                              : 'border-white/10 bg-white/5 hover:bg-white/10'
                          }`}
                        >
                          <input
                            type="radio"
                            name="track"
                            value={track}
                            checked={formData.track === track}
                            onChange={(e) => {
                              setFormData({ ...formData, track: e.target.value });
                              if (errors.track) setErrors({ ...errors, track: null });
                            }}
                            className="hidden"
                          />
                          <div className={`w-5 h-5 rounded-full border-2 mr-3 flex items-center justify-center ${
                            formData.track === track ? 'border-purple-500' : 'border-white/30'
                          }`}>
                            {formData.track === track && <div className="w-2.5 h-2.5 rounded-full bg-purple-500" />}
                          </div>
                          <span className="text-white font-medium">{track}</span>
                        </label>
                      ))}
                    </div>
                    {errors.track && <p className="mt-1.5 text-xs text-red-500 flex items-center gap-1"><AlertCircle size={12}/>{errors.track}</p>}
                  </div>
                </motion.div>
              )}

              {step === 2 && (
                <motion.div
                  key="step2"
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 20 }}
                  className="space-y-5"
                >
                  <div>
                    <label className="block text-sm font-medium text-white/70 mb-1.5">ФИО Капитана</label>
                    <input
                      type="text"
                      value={formData.captain.name}
                      onChange={(e) => updateCaptain('name', e.target.value)}
                      className={inputClass(errors['captain.name'])}
                      placeholder="Иванов Иван Иванович"
                    />
                    {errors['captain.name'] && <p className="mt-1.5 text-xs text-red-500 flex items-center gap-1"><AlertCircle size={12}/>{errors['captain.name']}</p>}
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-white/70 mb-1.5">Школа / Класс</label>
                    <input
                      type="text"
                      value={formData.captain.school}
                      onChange={(e) => updateCaptain('school', e.target.value)}
                      className={inputClass(errors['captain.school'])}
                      placeholder="Лицей №1, 11 класс"
                    />
                    {errors['captain.school'] && <p className="mt-1.5 text-xs text-red-500 flex items-center gap-1"><AlertCircle size={12}/>{errors['captain.school']}</p>}
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-white/70 mb-1.5">Telegram Username</label>
                    <input
                      type="text"
                      value={formData.captain.telegram}
                      onChange={(e) => updateCaptain('telegram', e.target.value)}
                      className={inputClass(errors['captain.telegram'])}
                      placeholder="@username"
                    />
                    {errors['captain.telegram'] && <p className="mt-1.5 text-xs text-red-500 flex items-center gap-1"><AlertCircle size={12}/>{errors['captain.telegram']}</p>}
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-white/70 mb-1.5">Номер телефона</label>
                    <input
                      type="tel"
                      value={formData.captain.phone}
                      onChange={(e) => updateCaptain('phone', e.target.value)}
                      className={inputClass(errors['captain.phone'])}
                      placeholder="+7 777 000 00 00"
                    />
                    {errors['captain.phone'] && <p className="mt-1.5 text-xs text-red-500 flex items-center gap-1"><AlertCircle size={12}/>{errors['captain.phone']}</p>}
                  </div>
                </motion.div>
              )}

              {step === 3 && (
                <motion.div
                  key="step3"
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 20 }}
                  className="space-y-6"
                >
                  <p className="text-sm text-white/60 mb-2">
                    В команде может быть от 3 до 5 человек (включая капитана).
                    Добавьте как минимум 2 участников.
                  </p>
                  
                  {errors.membersCount && (
                    <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-xl text-red-400 text-sm flex items-start gap-2">
                      <AlertCircle size={16} className="mt-0.5 shrink-0" />
                      <p>{errors.membersCount}</p>
                    </div>
                  )}

                  <div className="space-y-4">
                    {formData.members.map((member, index) => (
                      <div key={index} className="p-4 bg-white/5 border border-white/10 rounded-xl space-y-4 relative">
                        <div className="flex items-center justify-between mb-2">
                          <h4 className="text-white/80 font-medium text-sm">Участник {index + 1}</h4>
                          {index >= 2 && (
                            <button
                              onClick={() => removeMember(index)}
                              className="text-white/40 hover:text-red-400 transition-colors"
                            >
                              <Trash2 size={16} />
                            </button>
                          )}
                        </div>
                        
                        <div>
                          <input
                            type="text"
                            value={member.name}
                            onChange={(e) => updateMember(index, 'name', e.target.value)}
                            className={inputClass(errors[`member.${index}.name`])}
                            placeholder="ФИО"
                          />
                          {errors[`member.${index}.name`] && <p className="mt-1.5 text-xs text-red-500 flex items-center gap-1"><AlertCircle size={12}/>{errors[`member.${index}.name`]}</p>}
                        </div>

                        <div>
                          <input
                            type="text"
                            value={member.telegram}
                            onChange={(e) => updateMember(index, 'telegram', e.target.value)}
                            className={inputClass(errors[`member.${index}.telegram`])}
                            placeholder="Telegram (@username)"
                          />
                          {errors[`member.${index}.telegram`] && <p className="mt-1.5 text-xs text-red-500 flex items-center gap-1"><AlertCircle size={12}/>{errors[`member.${index}.telegram`]}</p>}
                        </div>
                      </div>
                    ))}
                  </div>

                  {formData.members.length < 4 && (
                    <button
                      onClick={addMember}
                      className="w-full py-3 border border-dashed border-white/20 rounded-xl text-white/70 hover:text-white hover:border-white/40 hover:bg-white/5 flex items-center justify-center gap-2 transition-all"
                    >
                      <UserPlus size={18} />
                      Добавить участника
                    </button>
                  )}
                </motion.div>
              )}

              {step === 4 && (
                <motion.div
                  key="step4"
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="flex flex-col items-center justify-center py-10 text-center"
                >
                  <motion.div
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    transition={{ type: "spring", stiffness: 200, damping: 15, delay: 0.2 }}
                  >
                    <CheckCircle className="w-24 h-24 text-green-500 mb-6" />
                  </motion.div>
                  <h3 className="text-2xl font-bold text-white mb-3">Заявка принята!</h3>
                  <p className="text-white/60 mb-8 max-w-sm">
                    Мы свяжемся с вами через Telegram для подтверждения. Следите за новостями в нашем канале!
                  </p>
                  <button
                    onClick={onClose}
                    className="px-8 py-3 bg-white/10 hover:bg-white/20 text-white rounded-xl font-medium transition-all"
                  >
                    Закрыть
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Footer / Controls */}
          {step !== 4 && (
            <div className="p-6 border-t border-white/10 flex items-center justify-between gap-4">
              {step > 1 ? (
                <button
                  onClick={handlePrev}
                  className="px-6 py-3 rounded-xl border border-white/10 text-white font-medium hover:bg-white/5 flex items-center gap-2 transition-all w-full sm:w-auto justify-center"
                >
                  <ChevronLeft size={18} />
                  Назад
                </button>
              ) : (
                <div /> // Spacer
              )}
              
              {step < 3 ? (
                <button
                  onClick={handleNext}
                  className="px-6 py-3 rounded-xl bg-gradient-to-r from-purple-600 to-blue-600 text-white font-medium hover:from-purple-500 hover:to-blue-500 flex items-center gap-2 transition-all w-full sm:w-auto justify-center shadow-lg shadow-purple-500/25"
                >
                  Далее
                  <ChevronRight size={18} />
                </button>
              ) : (
                <button
                  onClick={handleSubmit}
                  disabled={isSubmitting}
                  className={`px-8 py-3 rounded-xl bg-gradient-to-r from-purple-600 to-blue-600 text-white font-medium hover:from-purple-500 hover:to-blue-500 flex items-center gap-2 transition-all w-full sm:w-auto justify-center shadow-lg shadow-purple-500/25 ${isSubmitting ? 'opacity-70 cursor-not-allowed' : ''}`}
                >
                  {isSubmitting ? 'Отправка...' : 'Отправить заявку'}
                </button>
              )}
            </div>
          )}
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
